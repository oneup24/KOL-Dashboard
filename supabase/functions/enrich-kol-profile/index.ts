/**
 * Enrich KOL profile - Quick Add Fetch (Supabase Edge Function).
 *
 * The Add KOL dialog asks this endpoint to turn a pasted social profile link
 * or @handle into the public metadata a marketer would otherwise retype:
 * display name, avatar, followers, tier, bio, email and HK WhatsApp number.
 *
 * The waterfall runs three tiers so it works at $0 right away and upgrades
 * without a frontend change when a secret is added:
 *
 *   1. YouTube Data API v3 (when YOUTUBE_API_KEY is configured)
 *   2. Apify Instagram Profile Scraper (when APIFY_API_TOKEN is configured)
 *   3. Public OpenGraph / meta-tag fetch against a strict host allowlist
 *
 * Every tier failure degrades cleanly to the next one and, in the end, to a
 * 200 fallback answer that tells the dashboard to let the marketer fill the
 * rest by hand. The function never returns 500 for a Meta login wall.
 *
 * The caller must present a valid Supabase user JWT: the paid tiers are
 * quota-protected, so anonymous callers are refused before any outbound
 * request is made. Secrets live only in the function environment and are
 * redacted from every logged message.
 *
 * Plain fetch plus AbortController only, so the function has no dependencies.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey",
  "Access-Control-Max-Age": "86400",
};

type SocialPlatform =
  | "Instagram"
  | "Facebook"
  | "Threads"
  | "YouTube"
  | "TikTok"
  | "Xiaohongshu";

type KolTier = "Nano" | "Micro" | "Mid" | "Macro" | "Mega";

type EnrichSource = "youtube_api" | "apify" | "opengraph" | "fallback";

interface EnrichedProfile {
  name?: string;
  handle: string;
  platform: SocialPlatform;
  profileUrl: string;
  followers?: number;
  tier?: KolTier;
  avatar?: string;
  bio?: string;
  email?: string;
  whatsapp?: string;
  niches?: string[];
}

interface EnrichResponse {
  ok: boolean;
  partial: boolean;
  source: EnrichSource;
  hint?: string;
  profile?: EnrichedProfile;
}

interface Target {
  handle: string;
  platform: SocialPlatform;
  profileUrl: string;
}

type TargetResult =
  | { ok: true; target: Target }
  | { ok: false; reason: "bad_request" | "invalid_url" };

interface AuthConfig {
  url: string;
  key: string;
}

interface ProfileFields {
  name?: string;
  avatar?: string;
  bio?: string;
  followers?: number;
  email?: string;
  whatsapp?: string;
  niches?: string[];
}

const PLATFORMS: readonly SocialPlatform[] = [
  "Instagram",
  "Facebook",
  "Threads",
  "YouTube",
  "TikTok",
  "Xiaohongshu",
];

/** Public social hosts the OpenGraph tier is allowed to fetch. */
const SOCIAL_HOSTS: readonly { host: string; platform: SocialPlatform }[] = [
  { host: "instagram.com", platform: "Instagram" },
  { host: "facebook.com", platform: "Facebook" },
  { host: "fb.com", platform: "Facebook" },
  { host: "threads.net", platform: "Threads" },
  { host: "threads.com", platform: "Threads" },
  { host: "youtube.com", platform: "YouTube" },
  { host: "youtu.be", platform: "YouTube" },
  { host: "tiktok.com", platform: "TikTok" },
  { host: "xiaohongshu.com", platform: "Xiaohongshu" },
  { host: "xhslink.com", platform: "Xiaohongshu" },
];

/** First path segments that are never a creator handle. */
const RESERVED_SEGMENTS: ReadonlySet<string> = new Set([
  "p",
  "reel",
  "reels",
  "explore",
  "stories",
  "story",
  "tv",
  "accounts",
  "login",
  "signup",
  "share",
  "video",
  "watch",
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  quot: "\"",
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: " ",
};

const FALLBACK_HINT =
  "Meta blocked public preview — fill Name & Followers manually (or configure APIFY_API_TOKEN for automatic Instagram fetching).";

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const AUTH_TIMEOUT_MS = 8000;
const YOUTUBE_TIMEOUT_MS = 8000;
const APIFY_TIMEOUT_MS = 15000;
const OPENGRAPH_TIMEOUT_MS = 8000;
const HTML_LIMIT = 400000;

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Keeps keys, tokens and JWTs out of anything we log. */
function safeMessage(error: unknown): string {
  let text = error instanceof Error ? error.message : String(error);
  const secrets = [
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    Deno.env.get("SUPABASE_ANON_KEY"),
    Deno.env.get("APIFY_API_TOKEN"),
    Deno.env.get("YOUTUBE_API_KEY"),
  ];
  for (const secret of secrets) {
    if (secret && secret.length >= 4) text = text.split(secret).join("[redacted]");
  }
  text = text.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]");
  text = text.replace(/eyJ[A-Za-z0-9._-]{8,}/g, "[redacted]");
  text = text.replace(/([?&](?:token|key|apikey)=)[^&\s]+/gi, "$1[redacted]");
  return text.slice(0, 300);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Caller identity
// ---------------------------------------------------------------------------

function readAuthConfig(): AuthConfig | null {
  const url = Deno.env.get("SUPABASE_URL");
  const key =
    Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ""), key };
}

function readBearerToken(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : "";
}

/** Validates the caller's JWT with the Auth API before spending any quota. */
async function isValidJwt(config: AuthConfig, token: string): Promise<boolean> {
  try {
    const response = await fetchWithTimeout(
      config.url + "/auth/v1/user",
      { headers: { apikey: config.key, Authorization: "Bearer " + token } },
      AUTH_TIMEOUT_MS,
    );
    if (!response.ok) return false;
    await response.text();
    return true;
  } catch (error) {
    console.error("auth check failed", safeMessage(error));
    return false;
  }
}

// ---------------------------------------------------------------------------
// Target validation (SSRF guard)
// ---------------------------------------------------------------------------

/**
 * Rejects localhost, single-label intranet hosts, private/link-local/CGNAT
 * IPv4 ranges and loopback/ULA/link-local IPv6 addresses.
 */
function isPrivateHostname(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return true;
  }
  if (host === "::1" || host === "::" || host === "0.0.0.0") return true;
  if (host.includes(":")) {
    if (
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe80") ||
      host.startsWith("::ffff:")
    ) {
      return true;
    }
    return false;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const parts = ipv4.slice(1).map((part) => Number(part));
    if (parts.some((part) => !Number.isFinite(part) || part < 0 || part > 255)) return true;
    const a = parts[0];
    const b = parts[1];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (!host.includes(".")) return true;
  return false;
}

function platformFromHostname(hostname: string): SocialPlatform | null {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  for (const entry of SOCIAL_HOSTS) {
    if (host === entry.host || host.endsWith("." + entry.host)) return entry.platform;
  }
  return null;
}

function parsePlatform(raw: string): SocialPlatform | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  return PLATFORMS.find((entry) => entry.toLowerCase() === lower) ?? null;
}

function normaliseHandle(raw: string): string {
  let value = raw.trim().toLowerCase();
  while (value.startsWith("@")) value = value.slice(1);
  return value.replace(/\s+/g, "");
}

function isSafeHandle(value: string): boolean {
  return /^[a-z0-9._-]{1,64}$/.test(value) && !value.includes("..");
}

function handleFromUrlPath(platform: SocialPlatform, pathname: string): string {
  const segments = pathname
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean);
  if (segments.length === 0) return "";

  if (platform === "YouTube") {
    const at = segments.find((segment) => segment.startsWith("@"));
    if (at) return normaliseHandle(at);
    return normaliseHandle(segments[segments.length - 1] ?? "");
  }

  if (platform === "Xiaohongshu") {
    return normaliseHandle(segments[segments.length - 1] ?? "");
  }

  const first = segments[0] ?? "";
  if (RESERVED_SEGMENTS.has(first.toLowerCase())) return "";
  return normaliseHandle(first);
}

function buildProfileUrl(platform: SocialPlatform, handle: string): string {
  switch (platform) {
    case "Instagram":
      return "https://www.instagram.com/" + handle;
    case "Facebook":
      return "https://www.facebook.com/" + handle;
    case "Threads":
      return "https://www.threads.net/@" + handle;
    case "YouTube":
      return "https://www.youtube.com/@" + handle;
    case "TikTok":
      return "https://www.tiktok.com/@" + handle;
    case "Xiaohongshu":
      return "https://www.xiaohongshu.com/user/profile/" + handle;
  }
}

function resolveTarget(body: Record<string, unknown>): TargetResult {
  const rawUrl = readString(body.url).trim();
  const rawHandle = normaliseHandle(readString(body.handle));
  const rawPlatform = readString(body.platform);

  if (!rawUrl && !rawHandle) return { ok: false, reason: "bad_request" };

  let platform = parsePlatform(rawPlatform);
  let handle = "";
  let profileUrl = "";

  if (rawUrl) {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return { ok: false, reason: "invalid_url" };
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { ok: false, reason: "invalid_url" };
    }
    if (isPrivateHostname(url.hostname)) {
      return { ok: false, reason: "invalid_url" };
    }
    const hostPlatform = platformFromHostname(url.hostname);
    if (!hostPlatform) {
      return { ok: false, reason: "invalid_url" };
    }
    platform = hostPlatform;
    const extracted = handleFromUrlPath(hostPlatform, url.pathname);
    if (extracted && isSafeHandle(extracted)) handle = extracted;
    const path = url.pathname.replace(/\/+$/, "");
    profileUrl = "https://" + url.hostname.toLowerCase() + path;
  }

  if (rawHandle) {
    if (!isSafeHandle(rawHandle)) {
      return { ok: false, reason: rawUrl ? "invalid_url" : "bad_request" };
    }
    if (!handle) handle = rawHandle;
  }

  if (!handle) return { ok: false, reason: "invalid_url" };
  if (!platform) platform = "Instagram";
  if (!profileUrl) profileUrl = buildProfileUrl(platform, handle);

  return { ok: true, target: { handle, platform, profileUrl } };
}

// ---------------------------------------------------------------------------
// Text extraction
// ---------------------------------------------------------------------------

/** First valid email address in a piece of public profile text. */
function extractEmail(text: string): string | undefined {
  const match = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(text);
  if (!match) return undefined;
  const value = match[0].replace(/[.,;:]+$/, "");
  return value || undefined;
}

/** First HK 8-digit mobile/WhatsApp number, returned in +852 display form. */
function extractHkPhone(text: string): string | undefined {
  const match = /(?<!\d)(?:\+?852[\s-]?)?([456789]\d{3})[\s-]?(\d{4})(?!\d)/.exec(text);
  if (!match) return undefined;
  return "+852 " + match[1] + " " + match[2];
}

/**
 * Parses "21.5K", "1.2M", "12,345 followers" or "8.4K subscribers" into a
 * plain follower count. Prefers a match carrying a follower label.
 */
function parseFollowerText(text: string): number {
  const labelled =
    /(\d[\d,]*(?:\.\d+)?)\s*([kmb])?\s*(?:followers?|subs?|subscribers?|fans?|追蹤|追踪|粉絲|粉丝)/i.exec(
      text,
    );
  const plain = /(\d[\d,]*(?:\.\d+)?)\s*([kmb])?/i.exec(text);
  const match = labelled ?? plain;
  if (!match) return 0;
  const value = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(value) || value <= 0) return 0;
  const unit = (match[2] ?? "").toLowerCase();
  const multiplier =
    unit === "k" ? 1000 : unit === "m" ? 1000000 : unit === "b" ? 1000000000 : 1;
  return Math.round(value * multiplier);
}

/** Meta descriptions are free text; only trust a follower count with context. */
function extractFollowersFromMeta(text: string): number {
  const labelled =
    /(\d[\d,]*(?:\.\d+)?)\s*([kmb])?\s*(?:followers?|subs?|subscribers?|fans?|追蹤|追踪|粉絲|粉丝)/i.exec(
      text,
    );
  if (labelled) return parseFollowerText(labelled[0]);
  const unit = /(\d[\d,]*(?:\.\d+)?)\s*([kmb])(?=\s|$|[^\w])/i.exec(text);
  if (unit) return parseFollowerText(unit[0]);
  return 0;
}

function inferTier(followers: number): KolTier {
  if (followers >= 1000000) return "Mega";
  if (followers >= 100000) return "Macro";
  if (followers >= 50000) return "Mid";
  if (followers >= 10000) return "Micro";
  return "Nano";
}

function buildProfile(target: Target, fields: ProfileFields): EnrichedProfile {
  const profile: EnrichedProfile = {
    handle: target.handle,
    platform: target.platform,
    profileUrl: target.profileUrl,
  };
  if (fields.name) profile.name = fields.name;
  if (fields.avatar) profile.avatar = fields.avatar;
  if (fields.bio) profile.bio = fields.bio;
  if (typeof fields.followers === "number" && fields.followers > 0) {
    profile.followers = fields.followers;
    profile.tier = inferTier(fields.followers);
  }
  if (fields.email) profile.email = fields.email;
  if (fields.whatsapp) profile.whatsapp = fields.whatsapp;
  if (fields.niches && fields.niches.length > 0) profile.niches = fields.niches;
  return profile;
}

// ---------------------------------------------------------------------------
// Tier 1 - YouTube Data API v3
// ---------------------------------------------------------------------------

async function fetchYoutubeProfile(
  target: Target,
  apiKey: string,
): Promise<EnrichedProfile | null> {
  const lookup = async (forHandle: string): Promise<EnrichedProfile | null> => {
    const url =
      "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&forHandle=" +
      encodeURIComponent(forHandle) +
      "&key=" +
      encodeURIComponent(apiKey);
    const response = await fetchWithTimeout(
      url,
      { headers: { Accept: "application/json" } },
      YOUTUBE_TIMEOUT_MS,
    );
    if (!response.ok) {
      // The error body can echo the request URL, so only the status is logged.
      console.error("youtube api call failed with status " + response.status);
      return null;
    }
    const data: unknown = await response.json();
    const root = asRecord(data);
    const items = Array.isArray(root?.items) ? root.items : [];
    const first = asRecord(items[0]);
    if (!first) return null;

    const snippet = asRecord(first.snippet) ?? {};
    const statistics = asRecord(first.statistics) ?? {};
    const title = readString(snippet.title).trim();
    const description = readString(snippet.description).trim();
    const thumbnails = asRecord(snippet.thumbnails) ?? {};
    const avatar =
      readString(asRecord(thumbnails.high)?.url).trim() ||
      readString(asRecord(thumbnails.medium)?.url).trim() ||
      readString(asRecord(thumbnails.default)?.url).trim();
    const subscriberText = readString(statistics.subscriberCount).trim();
    const followers = subscriberText ? parseFollowerText(subscriberText) : 0;
    const contactText = [title, description].filter(Boolean).join("\n");

    if (!title && !description && !followers) return null;

    return buildProfile(target, {
      name: title || undefined,
      avatar: avatar || undefined,
      bio: description || undefined,
      followers: followers > 0 ? followers : undefined,
      email: extractEmail(contactText),
      whatsapp: extractHkPhone(contactText),
    });
  };

  try {
    // The API accepts handles with the @ prefix; the bare handle is a fallback.
    const prefixed = await lookup("@" + target.handle);
    if (prefixed) return prefixed;
    return await lookup(target.handle);
  } catch (error) {
    console.error("youtube api call failed", safeMessage(error));
    return null;
  }
}

// ---------------------------------------------------------------------------
// Tier 2 - Apify Instagram Profile Scraper
// ---------------------------------------------------------------------------

async function fetchApifyProfile(
  target: Target,
  token: string,
): Promise<EnrichedProfile | null> {
  try {
    const endpoint =
      "https://api.apify.com/v2/acts/apify~instagram-profile-scraper/run-sync-get-dataset-items?token=" +
      encodeURIComponent(token);
    const response = await fetchWithTimeout(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ usernames: [target.handle] }),
      },
      APIFY_TIMEOUT_MS,
    );
    if (!response.ok) {
      console.error("apify call failed with status " + response.status);
      return null;
    }
    const data: unknown = await response.json();
    const items = Array.isArray(data) ? data : [];
    const first = asRecord(items[0]);
    if (!first) return null;

    const username = readString(first.username).trim();
    const fullName = readString(first.fullName).trim();
    const biography = readString(first.biography).trim();
    const rawFollowers = first.followersCount;
    const followersCount =
      typeof rawFollowers === "number" && Number.isFinite(rawFollowers)
        ? Math.round(rawFollowers)
        : 0;
    const avatar =
      readString(first.profilePicUrlHD).trim() || readString(first.profilePicUrl).trim();
    const category = readString(first.businessCategoryName).trim();
    const niches = category
      .split(/[,/|·]/)
      .map((entry) => entry.trim())
      .filter(Boolean);

    const profile = buildProfile(target, {
      name: fullName || username || undefined,
      avatar: avatar || undefined,
      bio: biography || undefined,
      followers: followersCount > 0 ? followersCount : undefined,
      email: extractEmail(biography),
      whatsapp: extractHkPhone(biography),
      niches,
    });

    // An empty dataset item should fall through to the OpenGraph tier.
    if (!profile.name && !profile.bio && !profile.followers) return null;
    return profile;
  } catch (error) {
    console.error("apify call failed", safeMessage(error));
    return null;
  }
}

// ---------------------------------------------------------------------------
// Tier 3 - Free public OpenGraph / meta-tag fetch
// ---------------------------------------------------------------------------

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (full: string, hex: string) => {
      const code = parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    })
    .replace(/&#(\d+);/g, (full: string, dec: string) => {
      const code = parseInt(dec, 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    })
    .replace(/&([a-z][a-z0-9]*);/gi, (full: string, name: string) => {
      const replacement = NAMED_ENTITIES[name.toLowerCase()];
      return replacement !== undefined ? replacement : full;
    });
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tag)) !== null) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (!(name in attrs)) attrs[name] = value;
  }
  return attrs;
}

/** Collects the first content for each meta key (og:title, description, ...). */
function parseMetaTags(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  const metaRe = /<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRe.exec(html)) !== null) {
    const attrs = parseAttributes(match[0]);
    const key = (attrs.property || attrs.name || attrs.itemprop || "").trim().toLowerCase();
    const content = attrs.content;
    if (!key || typeof content !== "string") continue;
    if (!tags.has(key)) tags.set(key, decodeHtmlEntities(content).trim());
  }
  return tags;
}

/** Login walls and bare site names must never become the creator's name. */
function isLoginWallTitle(title: string): boolean {
  const cleaned = title.toLowerCase().replace(/\s+/g, " ").trim();
  if (!cleaned) return true;
  if (
    cleaned === "instagram" ||
    cleaned === "threads" ||
    cleaned === "facebook" ||
    cleaned === "tiktok" ||
    cleaned === "xiaohongshu" ||
    cleaned === "log in or sign up"
  ) {
    return true;
  }
  if (/^(log ?in|login)\b.*\b(instagram|threads|facebook)\b/.test(cleaned)) return true;
  if (cleaned.startsWith("login •") || cleaned.startsWith("login -")) return true;
  if (cleaned.startsWith("log in •") || cleaned.startsWith("log in -")) return true;
  if (cleaned.includes("log in or sign up") && cleaned.length <= 60) return true;
  return false;
}

function isLoginWallText(text: string): boolean {
  const cleaned = text.toLowerCase();
  return (
    cleaned.includes("create an account or log in") ||
    cleaned.includes("log in to instagram") ||
    cleaned.includes("log in to facebook") ||
    cleaned.includes("log into facebook") ||
    cleaned.includes("sign up to see photos and videos") ||
    cleaned.includes("log in or sign up to view")
  );
}

function cleanOgTitle(raw: string): string {
  let title = raw.trim();
  title = title.replace(/\s*[-–|]\s*YouTube\s*$/i, "");
  title = title.replace(/\s*[•|]\s*Instagram photos and videos\s*$/i, "");
  title = title.replace(/\s+on Instagram\s*$/i, "");
  title = title.replace(/\s*[|•-]\s*Facebook\s*$/i, "");
  title = title.replace(/\s*[|•-]\s*Threads\s*$/i, "");
  title = title.replace(/\s*[|•-]\s*TikTok\s*$/i, "");
  title = title.replace(/\s*\(@?[A-Za-z0-9._-]+\)\s*$/, "");
  return title.trim();
}

function safeAssetUrl(raw: string, base: URL): string | undefined {
  if (!raw) return undefined;
  try {
    const resolved = new URL(raw, base);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return undefined;
    return resolved.toString();
  } catch {
    return undefined;
  }
}

async function fetchOpenGraphProfile(target: Target): Promise<EnrichedProfile | null> {
  let url: URL;
  try {
    url = new URL(target.profileUrl);
  } catch {
    return null;
  }
  // Re-check the allowlist at fetch time — never fetch an arbitrary host.
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (isPrivateHostname(url.hostname)) return null;
  if (!platformFromHostname(url.hostname)) return null;

  try {
    const response = await fetchWithTimeout(
      url.toString(),
      {
        method: "GET",
        redirect: "follow",
        headers: {
          "User-Agent": BROWSER_USER_AGENT,
          "Accept-Language": "en-US,en;q=0.9,zh-HK;q=0.8",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      },
      OPENGRAPH_TIMEOUT_MS,
    );
    if (!response.ok) return null;

    // A redirect must still land on an allowlisted public social host.
    let finalUrl: URL;
    try {
      finalUrl = new URL(response.url || url.toString());
    } catch {
      return null;
    }
    if (isPrivateHostname(finalUrl.hostname) || !platformFromHostname(finalUrl.hostname)) {
      return null;
    }

    const html = (await response.text()).slice(0, HTML_LIMIT);
    const meta = parseMetaTags(html);

    const rawTitle = meta.get("og:title") || meta.get("twitter:title") || "";
    const rawDescription =
      meta.get("og:description") ||
      meta.get("description") ||
      meta.get("twitter:description") ||
      "";
    const rawImage = meta.get("og:image") || meta.get("twitter:image") || "";

    const wallTitle = isLoginWallTitle(rawTitle);
    const wallDescription = isLoginWallText(rawDescription);
    const safeTitle = wallTitle ? "" : rawTitle;
    const safeDescription = wallDescription ? "" : rawDescription;

    let name = safeTitle ? cleanOgTitle(safeTitle) : "";
    if (!name && safeDescription) {
      const fromDescription =
        /See Instagram photos and videos from (.+?) \(@?[A-Za-z0-9._-]+\)/i.exec(safeDescription);
      if (fromDescription) name = fromDescription[1].trim();
    }

    const bio = safeDescription
      ? safeDescription.replace(/\s*[-–|]\s*See Instagram photos and videos.*$/i, "").trim()
      : "";
    const contactText = [safeTitle, safeDescription].filter(Boolean).join("\n");
    const parsedFollowers = extractFollowersFromMeta(contactText);
    const followers = parsedFollowers > 0 ? parsedFollowers : undefined;
    const email = extractEmail(contactText);
    const whatsapp = extractHkPhone(contactText);
    const hasMeaningful = Boolean(name || followers || bio);
    if (!hasMeaningful) return null;

    const avatar = safeAssetUrl(rawImage, finalUrl);

    return buildProfile(target, {
      name: name || undefined,
      avatar,
      bio: bio || undefined,
      followers,
      email,
      whatsapp,
    });
  } catch (error) {
    console.error("opengraph fetch failed", safeMessage(error));
    return null;
  }
}

// ---------------------------------------------------------------------------
// Waterfall
// ---------------------------------------------------------------------------

async function enrich(target: Target): Promise<EnrichResponse> {
  if (target.platform === "YouTube") {
    const apiKey = Deno.env.get("YOUTUBE_API_KEY");
    if (apiKey) {
      const profile = await fetchYoutubeProfile(target, apiKey);
      if (profile) return { ok: true, partial: false, source: "youtube_api", profile };
    }
  }

  if (target.platform === "Instagram") {
    const apifyToken = Deno.env.get("APIFY_API_TOKEN");
    if (apifyToken) {
      const profile = await fetchApifyProfile(target, apifyToken);
      if (profile) return { ok: true, partial: false, source: "apify", profile };
    }
  }

  const ogProfile = await fetchOpenGraphProfile(target);
  if (ogProfile) {
    return {
      ok: true,
      partial: !ogProfile.followers,
      source: "opengraph",
      profile: ogProfile,
    };
  }

  return {
    ok: true,
    partial: true,
    source: "fallback",
    hint: FALLBACK_HINT,
    profile: {
      handle: target.handle,
      platform: target.platform,
      profileUrl: target.profileUrl,
    },
  };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, reason: "method_not_allowed" }, 405);
  }

  try {
    const config = readAuthConfig();
    if (!config) {
      return jsonResponse({ ok: false, reason: "server_misconfigured" }, 500);
    }

    const token = readBearerToken(request);
    if (!token) {
      return jsonResponse({ ok: false, reason: "unauthorized" }, 401);
    }
    if (!(await isValidJwt(config, token))) {
      return jsonResponse({ ok: false, reason: "unauthorized" }, 401);
    }

    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return jsonResponse({ ok: false, reason: "bad_request" }, 400);
    }
    const body = asRecord(raw);
    if (!body) {
      return jsonResponse({ ok: false, reason: "bad_request" }, 400);
    }

    const resolved = resolveTarget(body);
    if (!resolved.ok) {
      return jsonResponse({ ok: false, reason: resolved.reason }, 400);
    }

    const result = await enrich(resolved.target);
    return jsonResponse(result, 200);
  } catch (error) {
    console.error("enrich-kol-profile failed", safeMessage(error));
    return jsonResponse({ ok: false, reason: "server_error" }, 500);
  }
});

export {};
