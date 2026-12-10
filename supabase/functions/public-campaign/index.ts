/**
 * Public campaign page endpoint (Supabase Edge Function).
 *
 * The public KOL campaign page is anonymous: it renders a campaign the
 * marketing team has published. This function reads that campaign with the
 * server-side key and answers with a strictly sanitised object — only the
 * public content of the campaign, never the budget, the fee, the owner or
 * any KOL or application record.
 *
 * It talks to Postgres over the REST API with plain fetch, so the function
 * has no dependencies at all.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Max-Age": "86400",
};

/** The shape of a campaign row as it comes back from the REST API. */
interface CampaignRow {
  id: string;
  slug: string;
  name: string;
  payload: Record<string, unknown> | null;
}

interface RestConfig {
  url: string;
  key: string;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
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

/**
 * Looks the campaign up by slug. The slug is only unique inside a
 * workspace, so the oldest active campaign with that slug wins.
 */
async function loadCampaign(
  config: RestConfig,
  slug: string,
): Promise<CampaignRow | null> {
  const path = restPath("campaigns", {
    slug: "eq." + slug,
    status: "eq.Active",
    select: "id,slug,name,payload",
    order: "created_at.asc",
    limit: "1",
  });

  const response = await fetch(config.url + path, {
    headers: {
      apikey: config.key,
      Authorization: "Bearer " + config.key,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error("campaign lookup failed with status " + response.status);
  }

  const data: unknown = await response.json();
  if (!Array.isArray(data)) return null;
  const rows = data as CampaignRow[];
  return rows.length > 0 ? rows[0] : null;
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

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "GET") {
    return jsonResponse({ ok: false, reason: "method_not_allowed" }, 405);
  }

  const slug = (new URL(request.url).searchParams.get("slug") ?? "").trim();
  if (!slug) {
    return jsonResponse({ ok: false, reason: "missing_slug" }, 400);
  }

  const config = readConfig();
  if (!config) {
    return jsonResponse(
      { ok: false, reason: "server_error", message: "server configuration is missing" },
      500,
    );
  }

  try {
    const campaign = await loadCampaign(config, slug);
    if (!campaign) {
      return jsonResponse({ ok: false, reason: "not_found" }, 404);
    }

    const payload: Record<string, unknown> = campaign.payload ?? {};
    const feeDisplayEnabled = payload.feeDisplayEnabled === true;

    // Only the keys listed here may leave this function. Everything else in
    // the campaign payload (budget, fees, manager, internal notes) stays
    // on the server.
    const body = {
      id: campaign.id,
      slug: campaign.slug,
      name: campaign.name,
      productName: readString(payload.productName),
      productUrl: readString(payload.productUrl),
      productImage: readString(payload.productImage),
      productDescription: readString(payload.productDescription),
      campaignBrief: readString(payload.campaignBrief),
      requirements: readList(payload.requirements),
      deliverables: readList(payload.deliverables),
      platforms: readList(payload.platforms),
      variants: readList(payload.variants),
      mandatoryTags: readList(payload.mandatoryTags),
      mandatoryMentions: readList(payload.mandatoryMentions),
      disclosureText: readString(payload.disclosureText),
      feeDisplayEnabled,
      // The fee wording is only public when the campaign is meant to show a
      // fee at all; otherwise the key is left out entirely.
      ...(feeDisplayEnabled
        ? { feeDisplayText: readString(payload.feeDisplayText) }
        : {}),
      applicationDeadline: readString(payload.applicationDeadline),
      postStartDate: readString(payload.postStartDate),
      postEndDate: readString(payload.postEndDate),
      storeIds: readList(payload.storeIds),
      customQuestions: readList(payload.customQuestions),
    };

    return jsonResponse(body, 200);
  } catch (error) {
    return jsonResponse(
      { ok: false, reason: "server_error", message: safeMessage(error, config) },
      500,
    );
  }
});

export {};
