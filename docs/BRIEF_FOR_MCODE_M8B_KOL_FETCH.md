# BRIEF FOR MCODE — Milestone M8B: KOL Quick-Add `Fetch` Auto-Fill (`enrich-kol-profile`)

- **Role Split:** You (`mcode`) = **Dev** | Antigravity = **Lead + Reviewer** | Founder = **Product Owner**
- **Mandatory Pre-Read:** Read `AGENTS.md` and `docs/PLAYBOOK.md` before writing any code.
- **Stop Condition:** Implement every section below cleanly, run all verification gates (`npm run lint`, `npm run lint:functions`, `npm run build`), verify the security grep, and **STOP**. **Do NOT run `git commit` or `git push`.**
- **Zero New Dependencies:** Do NOT modify `package.json` or install npm packages.

---

## 1. Objective

Make **Quick Add KOL** genuinely quick: when the founder pastes an **Instagram / Threads / Facebook / YouTube / TikTok** URL or `@handle`, pressing **`Fetch`** (or auto-triggering when launched from the top Quick-Add bar on `/crm/kols`) automatically fetches public profile metadata (display name, avatar, followers, inferred tier, bio/notes, email, and HK WhatsApp number when present in bio) and pre-fills empty form fields.

Uses a **3-tier server-side waterfall** so it works at **$0 right away** via public OpenGraph metadata AND upgrades smoothly to **99% Instagram reliability** the moment `APIFY_API_TOKEN` (free tier gives `$5/mo`) or `YOUTUBE_API_KEY` is added to Supabase Edge Function Secrets — with **zero secrets in the browser**.

---

## 2. Exact Implementation Scope

### 2.1 New Authenticated Edge Function (`supabase/functions/enrich-kol-profile/index.ts`)

Zero dependencies (plain `fetch` + `AbortController` timeouts + `Deno.serve`). Follow the exact coding style of `supabase/functions/ultimate-pa/index.ts` and `public-confirm-read/index.ts`:

1. **CORS Headers:**
   ```ts
   const CORS_HEADERS: Record<string, string> = {
     "Access-Control-Allow-Origin": "*",
     "Access-Control-Allow-Methods": "POST, OPTIONS",
     "Access-Control-Allow-Headers": "authorization, content-type, apikey",
     "Access-Control-Max-Age": "86400",
   };
   ```
2. **Mandatory Auth Check (protects paid/Apify quota from anonymous callers):**
   - Extract `Authorization: Bearer <jwt>` from `request.headers`. If missing, return `401 { ok: false, reason: "unauthorized" }`.
   - Validate the JWT by calling `GET ${SUPABASE_URL}/auth/v1/user` with `apikey: <anon/publishable or service key>` (`Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")`) and `Authorization: Bearer <jwt>`. Return `401` if `!res.ok`.
3. **Request Body Validation (`POST` JSON):**
   - `{ url?: string; handle?: string; platform?: string }`
   - Derive normalized `handle`, `platform` (`Instagram` | `Facebook` | `Threads` | `YouTube` | `TikTok` | `Xiaohongshu`), and canonical HTTPS `profileUrl` (strictly reject non-`http:`/`https:` schemes and private/localhost IPs like `127.0.0.1`, `localhost`, `10.*`, `192.168.*`, `169.254.*` — basic SSRF protection!).
4. **3-Tier Enrichment Waterfall:**
   - Helper parsers:
     - `extractEmail(text)`: first valid email regex match.
     - `extractHkPhone(text)`: HK 8-digit phone/WhatsApp pattern (e.g. `(?:\+?852[\s-]?)?[456789]\d{3}[\s-]?\d{4}`).
     - `parseFollowerText(text)`: parses `"21.5K"`, `"1.2M"`, `"12,345 followers"`, `"8.4K subscribers"`.
     - `inferTier(followers)`: `>= 1_000_000` `"Mega"`, `>= 100_000` `"Macro"`, `>= 50_000` `"Mid"`, `>= 10_000` `"Micro"`, else `"Nano"`.
   - **Tier 1 — YouTube Data API v3** (when `platform === "YouTube"` and `Deno.env.get("YOUTUBE_API_KEY")` is set):
     - Call `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&forHandle=<handle>&key=<YOUTUBE_API_KEY>` (8s timeout).
     - Return `source: "youtube_api"`, `partial: false` with `name`, `avatar`, `followers`, `tier`, `bio`, `email`, `whatsapp`.
   - **Tier 2 — Apify Instagram Profile Scraper** (when `platform === "Instagram"` and `Deno.env.get("APIFY_API_TOKEN")` is set):
     - `POST https://api.apify.com/v2/acts/apify~instagram-profile-scraper/run-sync-get-dataset-items?token=${encodeURIComponent(apifyToken)}` with `{ usernames: [handle] }` (15s timeout).
     - Map first item: `fullName || username` → `name`, `followersCount` → `followers`, `profilePicUrlHD || profilePicUrl` → `avatar`, `biography` → `bio`, `businessCategoryName` → `niches: [...]`, plus `extractEmail(bio)` and `extractHkPhone(bio)`.
     - Return `source: "apify"`, `partial: false`.
   - **Tier 3 — Free Public OpenGraph / Meta-Tag Best-Effort Fetch (`$0`):**
     - Validate URL host is on the known public social host allowlist (`instagram.com`, `facebook.com`, `fb.com`, `threads.net`, `threads.com`, `youtube.com`, `youtu.be`, `tiktok.com`, `xiaohongshu.com`, `xhslink.com`) — prevents arbitrary SSRF fetches!
     - Fetch with desktop browser-like `User-Agent`, `Accept-Language: en-US,en;q=0.9,zh-HK;q=0.8`, 8s timeout.
     - Parse `<meta property="og:title" content="...">`, `<meta property="og:description" content="...">`, `<meta name="description" content="...">`, `<meta property="og:image" content="...">` (decoding basic HTML entities `&amp;`, `&#x27;`, `&quot;`, `&lt;`, `&gt;`).
     - Detect login-wall titles (e.g. `"Login • Instagram"`, `"Instagram"` alone, `"Log in or sign up"`) so garbage isn't filled as the creator's `name`.
     - If meaningful fields (`name` or `followers` or `bio`) were extracted, return `200 { ok: true, partial: !followers, source: "opengraph", profile: { ... } }`.
   - **Graceful Fallback (never 500 on Meta login wall):**
     - Return `200 { ok: true, partial: true, source: "fallback", hint: "Meta blocked public preview — fill Name & Followers manually (or configure APIFY_API_TOKEN for automatic Instagram fetching).", profile: { handle, platform, profileUrl } }`.
5. **Security:**
   - Redact `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `APIFY_API_TOKEN`, `YOUTUBE_API_KEY`, `Bearer ...`, and `eyJ...` JWTs inside `safeMessage(...)`.
   - Never throw unhandled rejections.

---

### 2.2 Frontend API Client (`src/services/kolEnrichApi.ts`)

Create a clean typed client:
- Export `EnrichedKolProfile`:
  ```ts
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
  ```
- Export `EnrichKolResult`:
  ```ts
  export interface EnrichKolResult {
    ok: boolean;
    partial: boolean;
    source: "youtube_api" | "apify" | "opengraph" | "fallback" | "local";
    hint?: string;
    profile?: EnrichedKolProfile;
    error?: string;
  }
  ```
- Export `enrichKolProfile(input: { url?: string; handle?: string; platform?: Platform }): Promise<EnrichKolResult>`:
  - If `!isSupabaseConfigured || !supabase`: return `{ ok: true, partial: true, source: "local", hint: "Connect Supabase to enable live profile fetching." }`.
  - Call `const { data } = await supabase.auth.getSession()`. If no `access_token`, return `{ ok: false, partial: true, source: "fallback", error: "Please sign in first to fetch creator profiles." }`.
  - `POST ${supabaseUrl}/functions/v1/enrich-kol-profile` with `Authorization: Bearer ${token}`, `Content-Type: application/json`, returning parsed `EnrichKolResult`.

---

### 2.3 Quick-Add `Fetch` UI (`src/components/kols/AddKolDialog.tsx` & `src/pages/KolsPage.tsx`)

1. **`src/components/kols/AddKolDialog.tsx`:**
   - Add optional prop `autoFetch?: boolean` to `AddKolDialogProps`.
   - Track `fetching: boolean`, `fetchStatus: { tone: "success" | "warn" | "error"; text: string } | null`, and `avatarUrl: string` inside state.
   - Right beside the `"Paste profile URL or @handle"` `<input>`, place a crisp **`Fetch`** button (`Sparkles` / `Loader2` icon from `lucide-react`, disabled while `fetching` or when both `source` and `form.handle` are empty).
   - Add `runFetch()`:
     - Parses `source || form.handle` via `parseKolSourceInput`.
     - If `findByHandle(parsed.handle)` matches an existing KOL, skip remote fetch (show the existing amber `"Already in CRM"` banner — Cache-First `$0`!).
     - Otherwise call `enrichKolProfile({ url: parsed.profileUrl, handle: parsed.handle || form.handle, platform: parsed.platform ?? form.platform })`.
     - **Non-destructive pre-fill:** Fill `name`, `followers`, `tier`, `email`, `whatsapp`, `niches`, `notes` (from `bio`), and `avatarUrl` ONLY where the field is currently empty (or default `"$0"` / `""`), so user edits are never overwritten.
     - Show clear inline banner:
       - Full fetch (`!result.partial`): emerald `"Auto-filled from ${sourceLabel}."`
       - Partial/fallback: amber `result.hint ?? "Partial details fetched — review and complete any missing fields."`
       - Error: rose `result.error`.
     - Show a small `w-10 h-10 rounded-full` avatar preview thumbnail when `avatarUrl` is fetched.
   - When `autoFetch` is `true` and `initialSource` is non-empty (and not already in CRM), run `runFetch()` once on mount (guarded by a `useRef` so React StrictMode doesn't double-call!).
   - On submit, pass `avatar: avatarUrl || undefined` and `lastSyncedAt: fetchedAt || undefined` into `addKol(...)` (check `NewKolInput` in `src/context/KolContext.tsx` accepts `avatar` and `lastSyncedAt`).
2. **`src/pages/KolsPage.tsx`:**
   - Pass `autoFetch` (`autoFetch={Boolean(quickSource.trim())}`) when opening `<AddKolDialog>` from the top `"Quick add from a link"` bar so pasting a link and hitting Enter / `Quick add` immediately opens the modal AND starts fetching!

---

## 3. Hard Boundaries & Out of Scope

- **Untouched Files / Directories (MUST NOT MODIFY):**
  - `supabase/migrations/*` (no schema change needed — `avatar`, `last_synced_at`, `profile_url`, `followers`, `tier`, `niches`, `notes` already exist!)
  - All existing `supabase/functions/*` (`public-campaign`, `public-apply`, `public-confirm-read`, `public-confirm-submit`, `xero-*`, `ultimate-pa`)
  - `src/pages/public/*`, `src/pages/SalesCampaignsPage.tsx`, `src/pages/OverviewPage.tsx`, `src/pages/SettlementsPage.tsx`, `src/pages/CommercePage.tsx`
  - `package.json`, `AGENTS.md`, `.env.local`
- **Security Rules:**
  - Zero `service_role` in `src/`.
  - Strict host allowlist in `enrich-kol-profile` (zero SSRF).
  - Mandatory JWT auth check in `enrich-kol-profile`.
  - **No `git commit` or `git push`.**

---

## 4. Mandatory Gates & Verification Report

Before stopping, run and report actual exit codes and outputs for:
1. `npm run lint` (`0` errors)
2. `npm run lint:functions` (`0` errors — confirms `enrich-kol-profile/index.ts` type-checks cleanly!)
3. `npm run build` (`0` errors, `dist/index.html` references `/KOL-Dashboard/`)
4. Security grep: `grep -rn "service_role" src/` → 0 matches.
5. Report exact changed/created files (`git status --short`), diff stats, and open items per `AGENTS.md`.
