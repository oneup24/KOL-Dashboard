import { isSupabaseConfigured, supabase, supabaseUrl } from "@/lib/supabase";
import type { KolTier, Platform } from "@/types";

/**
 * Typed client for the enrich-kol-profile Edge Function.
 *
 * The browser never talks to Instagram, Apify or YouTube directly: it sends
 * the pasted handle/link and the caller's session JWT to our Supabase Edge
 * Function, which owns every secret and every outbound request. Local mode
 * (no Supabase project) answers with a local hint so the dialog still works.
 */

export interface EnrichedKolProfile {
  name?: string;
  handle?: string;
  platform?: Platform;
  profileUrl?: string;
  followers?: number;
  tier?: KolTier;
  avatar?: string;
  bio?: string;
  email?: string;
  whatsapp?: string;
  niches?: string[];
}

export interface EnrichKolResult {
  ok: boolean;
  partial: boolean;
  source: "youtube_api" | "apify" | "opengraph" | "fallback" | "local";
  hint?: string;
  profile?: EnrichedKolProfile;
  error?: string;
}

const ENRICH_TIMEOUT_MS = 30000;
const PLATFORMS: readonly Platform[] = [
  "Instagram",
  "Facebook",
  "Threads",
  "YouTube",
  "TikTok",
  "Xiaohongshu",
];
const TIERS: readonly KolTier[] = ["Nano", "Micro", "Mid", "Macro", "Mega"];
const SOURCES: readonly EnrichKolResult["source"][] = [
  "youtube_api",
  "apify",
  "opengraph",
  "fallback",
  "local",
];

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const asNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(/,/g, ""));
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

const asSource = (value: unknown): EnrichKolResult["source"] | undefined => {
  if (typeof value !== "string") return undefined;
  return (SOURCES as readonly string[]).includes(value)
    ? (value as EnrichKolResult["source"])
    : undefined;
};

const normalizeProfile = (raw: unknown): EnrichedKolProfile | undefined => {
  const record = asRecord(raw);
  if (!record) return undefined;
  const profile: EnrichedKolProfile = {};

  const name = asString(record.name);
  if (name) profile.name = name;
  const handle = asString(record.handle);
  if (handle) profile.handle = handle;
  const profileUrl = asString(record.profileUrl);
  if (profileUrl) profile.profileUrl = profileUrl;
  const avatar = asString(record.avatar);
  if (avatar) profile.avatar = avatar;
  const bio = asString(record.bio);
  if (bio) profile.bio = bio;
  const email = asString(record.email);
  if (email) profile.email = email;
  const whatsapp = asString(record.whatsapp);
  if (whatsapp) profile.whatsapp = whatsapp;

  const platform = asString(record.platform);
  if (platform && (PLATFORMS as readonly string[]).includes(platform)) {
    profile.platform = platform as Platform;
  }
  const tier = asString(record.tier);
  if (tier && (TIERS as readonly string[]).includes(tier)) {
    profile.tier = tier as KolTier;
  }
  const followers = asNumber(record.followers);
  if (followers !== undefined && followers >= 0) profile.followers = Math.round(followers);
  if (Array.isArray(record.niches)) {
    const niches = record.niches
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (niches.length > 0) profile.niches = niches;
  }

  return Object.keys(profile).length > 0 ? profile : undefined;
};

const messageForReason = (reason: string): string => {
  if (reason === "unauthorized") return "Please sign in again to fetch creator profiles.";
  if (reason === "invalid_url" || reason === "bad_request") {
    return "Paste a valid Instagram, Threads, Facebook, YouTube, TikTok or Xiaohongshu profile link or @handle.";
  }
  if (reason === "server_misconfigured") {
    return "Profile fetching is not configured on the server yet.";
  }
  return "Could not fetch the profile right now — fill the details manually or try again.";
};

export const enrichKolProfile = async (input: {
  url?: string;
  handle?: string;
  platform?: Platform;
}): Promise<EnrichKolResult> => {
  if (!isSupabaseConfigured || !supabase) {
    return {
      ok: true,
      partial: true,
      source: "local",
      hint: "Connect Supabase to enable live profile fetching.",
    };
  }

  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token ?? "";
    if (!token) {
      return {
        ok: false,
        partial: true,
        source: "fallback",
        error: "Please sign in first to fetch creator profiles.",
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ENRICH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(supabaseUrl + "/functions/v1/enrich-kol-profile", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: input.url?.trim() || undefined,
          handle: input.handle?.trim() || undefined,
          platform: input.platform,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    let rawBody: unknown = null;
    try {
      rawBody = await response.json();
    } catch {
      rawBody = null;
    }
    const record = asRecord(rawBody);

    if (!response.ok) {
      const reason = asString(record?.reason) ?? asString(record?.error) ?? "";
      const fallbackError =
        response.status === 401
          ? "Please sign in again to fetch creator profiles."
          : "Could not fetch the profile right now — fill the details manually or try again.";
      return {
        ok: false,
        partial: true,
        source: "fallback",
        error: reason ? messageForReason(reason) : fallbackError,
      };
    }

    if (!record || record.ok !== true) {
      const reason = asString(record?.reason) ?? asString(record?.error) ?? "";
      return {
        ok: false,
        partial: true,
        source: "fallback",
        error: reason
          ? messageForReason(reason)
          : "Unexpected response from the profile fetch service.",
      };
    }

    const profile = normalizeProfile(record.profile);
    const hint = asString(record.hint);
    return {
      ok: true,
      partial: record.partial === true || !profile,
      source: asSource(record.source) ?? "fallback",
      ...(hint ? { hint } : {}),
      ...(profile ? { profile } : {}),
    };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      partial: true,
      source: "fallback",
      error: aborted
        ? "Profile fetch timed out — fill the details manually or try again."
        : "Could not reach the profile fetch service. Fill the details manually or try again.",
    };
  }
};
