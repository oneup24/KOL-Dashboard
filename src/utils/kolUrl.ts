import { normaliseHandle } from "@/data/seedKols";
import type { Platform } from "@/types";

/**
 * Reading a creator profile out of whatever the founder pasted.
 *
 * The cockpit replaces "open Notepad, retype the handle, retype the URL"
 * with one paste: a full profile link, a bare @handle, or a plain handle all
 * resolve to the same platform + handle + canonical profile URL.
 *
 * Pure functions only — no React, no window at module scope — so the parser
 * can be reasoned about and reused from a dialog, a filter or a test.
 */

/** Hosts that identify each platform, longest suffix first. */
const PLATFORM_HOSTS: { platform: Platform; host: string }[] = [
  { platform: "Instagram", host: "instagram.com" },
  { platform: "Facebook", host: "facebook.com" },
  { platform: "Facebook", host: "fb.com" },
  { platform: "Threads", host: "threads.net" },
  { platform: "Threads", host: "threads.com" },
  { platform: "YouTube", host: "youtube.com" },
  { platform: "YouTube", host: "youtu.be" },
  { platform: "TikTok", host: "tiktok.com" },
  { platform: "Xiaohongshu", host: "xiaohongshu.com" },
  { platform: "Xiaohongshu", host: "xhslink.com" },
];

/** True when the text looks like a link rather than a handle. */
const looksLikeUrl = (raw: string): boolean => {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return true;
  return !raw.startsWith("@") && /^[^\s]+\.[a-z]{2,}(\/|$|\?)/i.test(raw);
};

/** The platform a hostname belongs to, or null when it is not a social host. */
const platformFromHost = (host: string): Platform | null => {
  const cleaned = host.toLowerCase().replace(/^www\./, "");
  const match = PLATFORM_HOSTS.find(
    (entry) => cleaned === entry.host || cleaned.endsWith("." + entry.host),
  );
  return match ? match.platform : null;
};

/** Strips an @ and any surrounding whitespace from one path segment. */
const segmentHandle = (segment: string): string => segment.replace(/^@/, "").trim();

/**
 * The handle carried by one platform URL path.
 *
 * Each platform puts it somewhere different: Instagram and TikTok use the
 * first segment, Threads prefixes it with "@", YouTube uses the "@name"
 * segment, and Xiaohongshu keeps it at the end of a /user/profile/<id> path.
 */
const handleFromPath = (platform: Platform | null, segments: string[]): string => {
  if (segments.length === 0) return "";

  if (platform === "YouTube") {
    const at = segments.find((segment) => segment.startsWith("@"));
    if (at) return segmentHandle(at);
    return segmentHandle(segments[segments.length - 1] ?? "");
  }

  if (platform === "Xiaohongshu") {
    return segmentHandle(segments[segments.length - 1] ?? "");
  }

  return segmentHandle(segments[0] ?? "");
};

/**
 * Parses a pasted link or handle into the three values the CRM needs.
 *
 * @example parseKolSourceInput("https://www.instagram.com/nataliepang720/?igsh=abc")
 *   // { platform: "Instagram", handle: "nataliepang720", profileUrl: "https://instagram.com/nataliepang720" }
 */
export const parseKolSourceInput = (
  raw: string,
): { platform: Platform | null; handle: string; profileUrl?: string } => {
  const trimmed = raw.trim();
  if (!trimmed) return { platform: null, handle: "" };

  if (!looksLikeUrl(trimmed)) {
    return { platform: null, handle: normaliseHandle(trimmed) };
  }

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : "https://" + trimmed;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { platform: null, handle: normaliseHandle(trimmed) };
  }

  const platform = platformFromHost(url.hostname);
  const segments = url.pathname.split("/").map((s) => s.trim()).filter(Boolean);
  const handle = handleFromPath(platform, segments);

  const profileUrl = url.origin + (segments.length > 0 ? "/" + segments.join("/") : "");

  return {
    platform,
    handle: handle ? normaliseHandle(handle) : "",
    profileUrl,
  };
};

/** The profile link a platform uses for one handle, with no trailing slash. */
export const socialProfileUrl = (
  platform: Platform,
  handle: string,
  explicitUrl?: string,
): string => {
  const given = (explicitUrl ?? "").trim();
  if (given) return given;

  const value = normaliseHandle(handle);
  if (!value) return "";

  switch (platform) {
    case "Instagram":
      return "https://www.instagram.com/" + value;
    case "Facebook":
      return "https://www.facebook.com/" + value;
    case "Threads":
      return "https://www.threads.net/@" + value;
    case "YouTube":
      return "https://www.youtube.com/@" + value;
    case "TikTok":
      return "https://www.tiktok.com/@" + value;
    case "Xiaohongshu":
      return "https://www.xiaohongshu.com/user/profile/" + value;
    default:
      return "";
  }
};
