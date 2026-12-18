/**
 * Public magic-link read endpoint (Supabase Edge Function).
 *
 * A KOL opens #/confirm/<token> on a phone that has never been signed in.
 * This function is the only thing that page talks to: it resolves the token
 * to one application and answers with the public-safe slice of that
 * participant, their campaign, their creator record and the workspace brand.
 *
 * What may leave here is a deliberate allow-list. The campaign payload also
 * holds the budget, the per-KOL fee, the internal notes and the commission —
 * none of those keys are copied into the response, so a share link cannot
 * leak what the marketer negotiated.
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

interface RestConfig {
  url: string;
  key: string;
}

interface ApplicationRow {
  id: string;
  workspace_id: string;
  campaign_id: string;
  kol_entity_id: string;
  status: string;
  payload: Record<string, unknown> | null;
  outreach_tier: string | null;
  fulfillment_method: string | null;
  shipping_recipient: string | null;
  shipping_phone: string | null;
  shipping_address: string | null;
  pickup_preferred_date: string | null;
  confirmed_at: string | null;
  terms_accepted_at: string | null;
}

interface CampaignRow {
  id: string;
  slug: string;
  name: string;
  payload: Record<string, unknown> | null;
}

interface EntityRow {
  id: string;
  name: string;
  whatsapp: string | null;
}

interface ProfileRow {
  handle: string;
  primary_platform: string;
  shipping_address: string | null;
}

interface WorkspaceRow {
  name: string;
  brand_name: string | null;
  stores: unknown;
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

/** One PostgREST read. Throws with the status, never with the key. */
async function select(config: RestConfig, path: string): Promise<unknown[]> {
  const response = await fetch(config.url + path, {
    headers: {
      apikey: config.key,
      Authorization: "Bearer " + config.key,
      Accept: "application/json",
    },
  });
  if (!response.ok) {
    throw new Error("lookup failed with status " + response.status);
  }
  const data: unknown = await response.json();
  return Array.isArray(data) ? data : [];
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

  const token = (new URL(request.url).searchParams.get("token") ?? "").trim();
  if (!token) {
    return jsonResponse({ ok: false, reason: "missing_token" }, 400);
  }

  const config = readConfig();
  if (!config) {
    return jsonResponse(
      { ok: false, reason: "server_error", message: "server configuration is missing" },
      500,
    );
  }

  try {
    const applicationRows = (await select(
      config,
      restPath("applications", {
        confirm_token: "eq." + token,
        select:
          "id,workspace_id,campaign_id,kol_entity_id,status,payload,outreach_tier," +
          "fulfillment_method,shipping_recipient,shipping_phone,shipping_address," +
          "pickup_preferred_date,confirmed_at,terms_accepted_at",
        limit: "1",
      }),
    )) as ApplicationRow[];

    const application = applicationRows[0];
    if (!application) {
      return jsonResponse({ ok: false, reason: "not_found" }, 404);
    }

    // Everything the page renders, read in one round of parallel lookups.
    const [campaignRows, entityRows, profileRows, workspaceRows] = await Promise.all([
      select(
        config,
        restPath("campaigns", {
          id: "eq." + application.campaign_id,
          select: "id,slug,name,payload",
          limit: "1",
        }),
      ),
      select(
        config,
        restPath("crm_entities", {
          id: "eq." + application.kol_entity_id,
          select: "id,name,whatsapp",
          limit: "1",
        }),
      ),
      select(
        config,
        restPath("kol_profiles", {
          entity_id: "eq." + application.kol_entity_id,
          select: "handle,primary_platform,shipping_address",
          limit: "1",
        }),
      ),
      select(
        config,
        restPath("workspaces", {
          id: "eq." + application.workspace_id,
          select: "name,brand_name,stores",
          limit: "1",
        }),
      ),
    ]);

    const campaign = (campaignRows as CampaignRow[])[0];
    const entity = (entityRows as EntityRow[])[0];
    const profile = (profileRows as ProfileRow[])[0];
    const workspace = (workspaceRows as WorkspaceRow[])[0];

    const applicationPayload: Record<string, unknown> = application.payload ?? {};
    const campaignPayload: Record<string, unknown> = campaign?.payload ?? {};
    const feeDisplayEnabled = campaignPayload.feeDisplayEnabled === true;

    return jsonResponse(
      {
        application: {
          id: application.id,
          status: application.status,
          outreachTier: application.outreach_tier,
          variantId: readString(applicationPayload.variantId),
          pickupStoreId: readString(applicationPayload.pickupStoreId),
          fulfillmentMethod: application.fulfillment_method,
          shippingRecipient: application.shipping_recipient,
          shippingPhone: application.shipping_phone,
          shippingAddress: application.shipping_address,
          pickupPreferredDate: application.pickup_preferred_date,
          confirmedAt: application.confirmed_at,
          termsAcceptedAt: application.terms_accepted_at,
        },
        kol: {
          name: entity?.name ?? "",
          handle: profile?.handle ?? "",
          whatsapp: entity?.whatsapp ?? "",
          shippingAddress: profile?.shipping_address ?? "",
        },
        campaign: {
          id: campaign?.id ?? "",
          slug: campaign?.slug ?? "",
          name: campaign?.name ?? "",
          productName: readString(campaignPayload.productName),
          productUrl: readString(campaignPayload.productUrl),
          productImage: readString(campaignPayload.productImage),
          deliverables: readList(campaignPayload.deliverables),
          variants: readList(campaignPayload.variants),
          disclosureText: readString(campaignPayload.disclosureText),
          feeDisplayEnabled,
          // The fee wording is only public when the campaign is meant to show
          // a fee at all; otherwise the key is left empty on purpose.
          feeDisplayText: feeDisplayEnabled ? readString(campaignPayload.feeDisplayText) : "",
          postStartDate: readString(campaignPayload.postStartDate),
          postEndDate: readString(campaignPayload.postEndDate),
          storeIds: readList(campaignPayload.storeIds),
        },
        workspace: {
          brandName: workspace?.brand_name ?? workspace?.name ?? "",
          stores: readList(workspace?.stores),
        },
      },
      200,
    );
  } catch (error) {
    return jsonResponse(
      { ok: false, reason: "server_error", message: safeMessage(error, config) },
      500,
    );
  }
});

export {};
