/**
 * Public application endpoint (Supabase Edge Function).
 *
 * The public KOL campaign page posts an application form. This function
 * validates it, resolves (or creates) the KOL inside the campaign's own
 * workspace and records one application row. It talks to Postgres over the
 * REST API with the server-side key, so the anonymous page never needs a
 * database credential of its own and the anonymous role needs no table
 * privileges at all.
 *
 * It has no dependencies: plain fetch against the REST API only.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Max-Age": "86400",
};

/** Fields the public form has to send. */
const REQUIRED_FIELDS = [
  "slug",
  "name",
  "handle",
  "platform",
  "followers",
  "whatsapp",
  "email",
  "pickupStoreId",
];

interface RestConfig {
  url: string;
  key: string;
}

interface RestInit {
  method: "GET" | "POST" | "PATCH";
  body?: unknown;
  prefer?: string;
  extraHeaders?: Record<string, string>;
}

interface RestResult {
  ok: boolean;
  status: number;
  data: unknown;
  errorText: string;
  headers: Headers;
}

interface CampaignRow {
  id: string;
  slug: string;
  name: string;
  workspace_id: string;
  legacy_id: number | null;
  payload: Record<string, unknown> | null;
}

interface EntityRow {
  id: string;
  code: string;
  status: string;
  legacy_id: number | null;
}

interface ProfileRow {
  entity_id: string;
  handle: string;
  platforms: string[] | null;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** A field counts as missing when it is absent or a blank string. */
function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim().length === 0;
  return false;
}

/**
 * The hidden fields of the form. A real browser leaves them empty, so
 * anything in them is a bot.
 */
function honeypotFilled(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0;
  if (value === undefined || value === null) return false;
  return true;
}

/**
 * Normalises a social handle for CRM lookups: trims, lowercases, drops a
 * leading "@" and removes inner whitespace.
 */
function normaliseHandle(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@/, "").replace(/\s+/g, "");
}

/**
 * Parses a follower count that arrives as free text ("25K", "1.2M", "1200")
 * into a plain number.
 */
function parseFollowerCount(raw: unknown): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? Math.round(raw) : 0;
  }
  if (typeof raw !== "string") return 0;
  const cleaned = raw.trim().toLowerCase().replace(/,/g, "").replace(/\s+/g, "");
  const match = /^(\d+(?:\.\d+)?)([km])?/.exec(cleaned);
  if (!match) return 0;
  const value = parseFloat(match[1]);
  if (!Number.isFinite(value)) return 0;
  const multiplier = match[2] === "k" ? 1000 : match[2] === "m" ? 1000000 : 1;
  return Math.round(value * multiplier);
}

/** The human readable code of a KOL row: KOL-<handle>. */
function kolCode(handle: string): string {
  return "KOL-" + handle.replace(/[^a-z0-9]/g, "-");
}

/** APP-YYYYMMDD-XXXX, with the suffix taken from a random UUID. */
function buildApplicationId(now: Date): string {
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 4).toUpperCase();
  return "APP-" + year + month + day + "-" + suffix;
}

/** Builds a REST path with an encoded query string. */
function restPath(table: string, params: Record<string, string>): string {
  const query = Object.entries(params)
    .map((entry) => entry[0] + "=" + encodeURIComponent(entry[1]))
    .join("&");
  return "/rest/v1/" + table + (query ? "?" + query : "");
}

/** Reads the server side configuration from the function environment. */
function readConfig(): RestConfig | null {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ""), key };
}

async function rest(
  config: RestConfig,
  path: string,
  init: RestInit,
): Promise<RestResult> {
  const headers: Record<string, string> = {
    apikey: config.key,
    Authorization: "Bearer " + config.key,
    Accept: "application/json",
  };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.prefer) headers["Prefer"] = init.prefer;
  for (const entry of Object.entries(init.extraHeaders ?? {})) {
    headers[entry[0]] = entry[1];
  }

  const response = await fetch(config.url + path, {
    method: init.method,
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = null;
    }
  }

  return {
    ok: response.ok,
    status: response.status,
    data,
    errorText: text,
    headers: response.headers,
  };
}

async function readRows<T>(config: RestConfig, path: string): Promise<T[]> {
  const result = await rest(config, path, { method: "GET" });
  if (!result.ok) {
    throw new Error("REST read failed with status " + result.status);
  }
  return Array.isArray(result.data) ? (result.data as T[]) : [];
}

async function readEntityById(
  config: RestConfig,
  entityId: string,
): Promise<EntityRow | null> {
  const path = restPath("crm_entities", {
    id: "eq." + entityId,
    select: "id,code,status,legacy_id",
    limit: "1",
  });
  const rows = await readRows<EntityRow>(config, path);
  return rows.length > 0 ? rows[0] : null;
}

async function readEntityByCode(
  config: RestConfig,
  workspaceId: string,
  code: string,
): Promise<EntityRow | null> {
  const path = restPath("crm_entities", {
    workspace_id: "eq." + workspaceId,
    code: "eq." + code,
    select: "id,code,status,legacy_id",
    limit: "1",
  });
  const rows = await readRows<EntityRow>(config, path);
  return rows.length > 0 ? rows[0] : null;
}

async function readProfileByEntity(
  config: RestConfig,
  entityId: string,
): Promise<ProfileRow | null> {
  const path = restPath("kol_profiles", {
    entity_id: "eq." + entityId,
    select: "entity_id,handle,platforms",
    limit: "1",
  });
  const rows = await readRows<ProfileRow>(config, path);
  return rows.length > 0 ? rows[0] : null;
}

/** The highest numeric KOL id already used in that workspace. */
async function readMaxLegacyId(
  config: RestConfig,
  workspaceId: string,
): Promise<number> {
  const path = restPath("crm_entities", {
    workspace_id: "eq." + workspaceId,
    legacy_id: "not.is.null",
    select: "legacy_id",
    order: "legacy_id.desc",
    limit: "1",
  });
  const rows = await readRows<{ legacy_id: number | null }>(config, path);
  const value = rows.length > 0 ? rows[0].legacy_id : null;
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** How many applications the campaign has already received. */
async function countApplications(
  config: RestConfig,
  campaignId: string,
): Promise<number> {
  const path = restPath("applications", {
    campaign_id: "eq." + campaignId,
    select: "id",
  });
  const result = await rest(config, path, {
    method: "GET",
    prefer: "count=exact",
    extraHeaders: { Range: "0-0" },
  });
  if (!result.ok) {
    throw new Error("application count failed with status " + result.status);
  }
  const contentRange = result.headers.get("content-range") ?? "";
  const total = /\/(\d+)\s*$/.exec(contentRange);
  if (total) return Number(total[1]);
  return Array.isArray(result.data) ? result.data.length : 0;
}

/** Keeps the key and the project URL out of any message we return. */
function safeMessage(error: unknown, config: RestConfig): string {
  let text = error instanceof Error ? error.message : String(error);
  if (config.key) text = text.split(config.key).join("[redacted]");
  if (config.url) text = text.split(config.url).join("[redacted]");
  text = text.replace(/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer [redacted]");
  text = text.replace(/eyJ[A-Za-z0-9._-]{8,}/g, "[redacted]");
  return text.slice(0, 300);
}

/** The answers to the custom campaign questions, keyed by question id. */
function readCustomAnswers(value: unknown): Record<string, string> | undefined {
  if (!isPlainObject(value)) return undefined;
  const answers: Record<string, string> = {};
  for (const entry of Object.entries(value)) {
    const text = readString(entry[1]).trim();
    if (text) answers[entry[0]] = text;
  }
  return Object.keys(answers).length > 0 ? answers : undefined;
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, reason: "method_not_allowed" }, 405);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await request.text()) as unknown;
  } catch {
    return jsonResponse({ ok: false, reason: "bad_request" }, 400);
  }
  if (!isPlainObject(parsed)) {
    return jsonResponse({ ok: false, reason: "bad_request" }, 400);
  }
  const body = parsed;

  // Honeypot: the hidden fields are never read into anything we store.
  if (honeypotFilled(body.website) || honeypotFilled(body._hp)) {
    return jsonResponse({ ok: false, reason: "spam" }, 400);
  }

  const missing = REQUIRED_FIELDS.filter((field) => isBlank(body[field]));
  if (missing.length > 0) {
    return jsonResponse({ ok: false, reason: "missing_fields", fields: missing }, 400);
  }

  const config = readConfig();
  if (!config) {
    return jsonResponse(
      { ok: false, reason: "server_error", message: "server configuration is missing" },
      500,
    );
  }

  try {
    const slug = readString(body.slug).trim();
    const name = readString(body.name).trim();
    const handle = normaliseHandle(readString(body.handle));
    const platform = readString(body.platform).trim();
    const followers = parseFollowerCount(body.followers);
    const whatsapp = readString(body.whatsapp).trim();
    const email = readString(body.email).trim();
    const pickupStoreId = readString(body.pickupStoreId).trim();
    const notes = readString(body.notes).trim();
    const customAnswers = readCustomAnswers(body.customAnswers);

    // 1. The campaign. The slug is only unique inside a workspace, so the
    //    oldest active campaign with that slug wins.
    const campaigns = await readRows<CampaignRow>(
      config,
      restPath("campaigns", {
        slug: "eq." + slug,
        status: "eq.Active",
        select: "id,slug,name,workspace_id,legacy_id,payload",
        order: "created_at.asc",
        limit: "1",
      }),
    );
    const campaign = campaigns.length > 0 ? campaigns[0] : null;
    if (!campaign) {
      return jsonResponse({ ok: false, reason: "not_found" }, 404);
    }
    const payload: Record<string, unknown> = campaign.payload ?? {};
    const workspaceId = campaign.workspace_id;

    // 2. The deadline. A date before today (UTC) closes the campaign.
    const deadline = readString(payload.applicationDeadline).trim();
    if (deadline) {
      const deadlineDate = deadline.slice(0, 10);
      const todayUtc = new Date().toISOString().slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(deadlineDate) && deadlineDate < todayUtc) {
        return jsonResponse({ ok: false, reason: "closed" }, 403);
      }
    }

    // 3. The cap. Without a limit the campaign takes no applications.
    const maxApplications = readNumber(payload.maxApplications) ?? 0;
    const existingApplications = await countApplications(config, campaign.id);
    if (existingApplications >= maxApplications) {
      return jsonResponse({ ok: false, reason: "limit_reached" }, 403);
    }

    // 4. The KOL, inside the campaign's own workspace.
    const code = kolCode(handle);
    const profiles = await readRows<ProfileRow>(
      config,
      restPath("kol_profiles", {
        workspace_id: "eq." + workspaceId,
        handle: "eq." + handle,
        select: "entity_id,handle",
        limit: "1",
      }),
    );

    let entity: EntityRow | null = null;
    if (profiles.length > 0) {
      entity = await readEntityById(config, profiles[0].entity_id);
    } else {
      entity = await readEntityByCode(config, workspaceId, code);
    }

    // A blacklisted KOL is refused before anything is written.
    if (entity && entity.status === "blacklist") {
      return jsonResponse({ ok: false, reason: "blacklisted" }, 403);
    }

    let savedEntity: EntityRow | null = null;

    if (entity) {
      // An existing KOL: patch only contact details so tags, notes,
      // payout_details, code, and legacy_id stay intact.
      const result = await rest(
        config,
        restPath("crm_entities", { id: "eq." + entity.id }),
        {
          method: "PATCH",
          body: {
            name,
            whatsapp,
            email,
            updated_at: new Date().toISOString(),
          },
          prefer: "return=representation",
        },
      );
      if (!result.ok) {
        if (result.status === 409) {
          return jsonResponse({ ok: false, reason: "conflict" }, 409);
        }
        throw new Error("crm_entities update failed with status " + result.status);
      }
      savedEntity = entity;
    } else {
      // A new KOL: allocate the next numeric id and insert.
      const entityBody: Record<string, unknown> = {
        workspace_id: workspaceId,
        type: "kol",
        name,
        whatsapp,
        email,
        status: "active",
        tags: [],
      };
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const maxLegacyId = await readMaxLegacyId(config, workspaceId);
        const legacyId = maxLegacyId + attempt;
        const result = await rest(
          config,
          restPath("crm_entities", { on_conflict: "workspace_id,code" }),
          {
            method: "POST",
            body: { ...entityBody, code, legacy_id: legacyId },
            // ignore-duplicates: when another request created the same KOL
            // a moment ago we must not overwrite its legacy_id.
            prefer: "resolution=ignore-duplicates,return=representation",
          },
        );
        if (result.ok) {
          savedEntity = await readEntityByCode(config, workspaceId, code);
          break;
        }
        // The number was taken in the meantime: allocate the next one.
        if (result.status === 409 && /legacy_id/i.test(result.errorText)) continue;
        if (result.status === 409) {
          return jsonResponse({ ok: false, reason: "conflict" }, 409);
        }
        throw new Error("crm_entities insert failed with status " + result.status);
      }
      if (!savedEntity) {
        return jsonResponse({ ok: false, reason: "conflict" }, 409);
      }
    }

    // The code is derived from the handle, so two different handles can map
    // onto the same code. Never take over a KOL that belongs to another
    // handle.
    const profileOfEntity = await readProfileByEntity(config, savedEntity.id);
    if (profileOfEntity && profileOfEntity.handle !== handle) {
      return jsonResponse({ ok: false, reason: "conflict" }, 409);
    }

    const profileResult = profileOfEntity
      ? await rest(
          config,
          restPath("kol_profiles", { entity_id: "eq." + savedEntity.id }),
          {
            method: "PATCH",
            body: {
              ...(followers > 0 ? { followers } : {}),
              platforms: Array.from(
                new Set([...(profileOfEntity.platforms ?? []), platform]),
              ),
            },
            prefer: "return=representation",
          },
        )
      : await rest(
          config,
          restPath("kol_profiles", { on_conflict: "entity_id" }),
          {
            method: "POST",
            body: {
              entity_id: savedEntity.id,
              workspace_id: workspaceId,
              handle,
              primary_platform: platform,
              platforms: [platform],
              followers,
              er: 0,
              tier: "Micro",
              rate_card: "$0",
              source: "inbound",
              rating: 0,
              niches: [],
              region: "HK",
              avatar: "",
              posts: [],
            },
            prefer: "resolution=merge-duplicates,return=representation",
          },
        );
    if (!profileResult.ok) {
      if (profileResult.status === 409) {
        return jsonResponse({ ok: false, reason: "conflict" }, 409);
      }
      throw new Error("kol_profiles upsert failed with status " + profileResult.status);
    }

    // 5. The application. The payload is the domain snapshot the dashboard
    //    reads: the numeric campaign and KOL ids join it back to both.
    const applicationId = buildApplicationId(new Date());
    const nowIso = new Date().toISOString();
    const numericCampaignId = readNumber(campaign.legacy_id) ?? 0;
    const numericKolId = readNumber(savedEntity.legacy_id) ?? 0;

    const applicationResult = await rest(config, restPath("applications", {}), {
      method: "POST",
      body: {
        id: applicationId,
        workspace_id: workspaceId,
        campaign_id: campaign.id,
        kol_entity_id: savedEntity.id,
        status: "New",
        settlement_id: null,
        applied_at: nowIso,
        updated_at: nowIso,
        payload: {
          id: applicationId,
          campaignId: numericCampaignId,
          kolId: numericKolId,
          status: "New",
          appliedAt: nowIso,
          updatedAt: nowIso,
          pickupStoreId,
          platform,
          followers,
          whatsapp,
          email,
          handle,
          name,
          ...(notes ? { notes } : {}),
          ...(customAnswers ? { customAnswers } : {}),
        },
      },
      prefer: "return=representation",
    });
    if (!applicationResult.ok) {
      throw new Error("applications insert failed with status " + applicationResult.status);
    }

    return jsonResponse({ ok: true, applicationId }, 201);
  } catch (error) {
    return jsonResponse(
      { ok: false, reason: "server_error", message: safeMessage(error, config) },
      500,
    );
  }
});

export {};
