/**
 * Public magic-link submit endpoint (Supabase Edge Function).
 *
 * A KOL confirms courier delivery or store pickup on their phone. This is
 * the write half of #/confirm/<token>: it validates the submission, stamps
 * the confirmation, advances an early-stage application to Approved without
 * ever moving a later stage backwards, and writes the delivery details back
 * onto the creator record so the next link prefills.
 *
 * The token is the only credential, so nothing here trusts the client: the
 * row is looked up by token, and the fields that get written are the ones
 * this function decides to write.
 *
 * Plain fetch to PostgREST, no dependencies, and the service key never
 * appears in a response.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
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
  kol_entity_id: string;
  status: string;
  payload: Record<string, unknown> | null;
  outreach_tier: string | null;
}

interface EntityRow {
  id: string;
  whatsapp: string | null;
}

type FulfillmentMethod = "courier" | "store_pickup";

interface Submission {
  token: string;
  fulfillmentMethod: FulfillmentMethod;
  variantId: string;
  shippingRecipient: string;
  shippingPhone: string;
  shippingAddress: string;
  pickupStoreId: string;
  pickupPreferredDate: string;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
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

const authHeaders = (config: RestConfig): Record<string, string> => ({
  apikey: config.key,
  Authorization: "Bearer " + config.key,
  Accept: "application/json",
});

/** One PostgREST read. Throws with the status, never with the key. */
async function select(config: RestConfig, path: string): Promise<unknown[]> {
  const response = await fetch(config.url + path, { headers: authHeaders(config) });
  if (!response.ok) {
    throw new Error("lookup failed with status " + response.status);
  }
  const data: unknown = await response.json();
  return Array.isArray(data) ? data : [];
}

/** One PostgREST write. Only the columns it is given are touched. */
async function patch(
  config: RestConfig,
  table: string,
  filter: Record<string, string>,
  body: Record<string, unknown>,
): Promise<void> {
  const response = await fetch(config.url + restPath(table, filter), {
    method: "PATCH",
    headers: {
      ...authHeaders(config),
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error("write failed with status " + response.status);
  }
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

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Reads and validates the body.
 *
 * Returns either the message to send back or the submission — never both,
 * so the caller cannot forget to check one of them.
 */
function readSubmission(
  raw: unknown,
): { error: { reason: string; message: string } } | { submission: Submission } {
  if (!raw || typeof raw !== "object") {
    return { error: { reason: "invalid_json", message: "We could not read that submission." } };
  }
  const body = raw as Record<string, unknown>;

  const token = readString(body.token);
  if (!token) {
    return { error: { reason: "missing_token", message: "This confirmation link is not valid." } };
  }

  if (body.termsAccepted !== true) {
    return {
      error: {
        reason: "terms_required",
        message: "Please accept the collaboration terms to continue.",
      },
    };
  }

  const method = readString(body.fulfillmentMethod);
  if (method !== "courier" && method !== "store_pickup") {
    return {
      error: {
        reason: "invalid_method",
        message: "Choose courier delivery or store pickup.",
      },
    };
  }

  const submission: Submission = {
    token,
    fulfillmentMethod: method,
    variantId: readString(body.variantId),
    shippingRecipient: readString(body.shippingRecipient),
    shippingPhone: readString(body.shippingPhone),
    shippingAddress: readString(body.shippingAddress),
    pickupStoreId: readString(body.pickupStoreId),
    pickupPreferredDate: readString(body.pickupPreferredDate),
  };

  if (method === "courier") {
    if (
      !submission.shippingRecipient ||
      !submission.shippingPhone ||
      !submission.shippingAddress
    ) {
      return {
        error: {
          reason: "missing_fields",
          message: "Please fill in the recipient, contact number and delivery address.",
        },
      };
    }
  } else if (!submission.pickupStoreId) {
    return {
      error: { reason: "missing_store", message: "Please choose a store to collect from." },
    };
  }

  return { submission };
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, reason: "method_not_allowed" }, 405);
  }

  const config = readConfig();
  if (!config) {
    return jsonResponse(
      { ok: false, reason: "server_error", message: "server configuration is missing" },
      500,
    );
  }

  const raw: unknown = await request.json().catch(() => null);
  const parsed = readSubmission(raw);
  if ("error" in parsed) {
    return jsonResponse({ ok: false, ...parsed.error }, 400);
  }
  const submission = parsed.submission;

  try {
    const applicationRows = (await select(
      config,
      restPath("applications", {
        confirm_token: "eq." + submission.token,
        select: "id,workspace_id,kol_entity_id,status,payload,outreach_tier",
        limit: "1",
      }),
    )) as ApplicationRow[];

    const application = applicationRows[0];
    if (!application) {
      return jsonResponse(
        { ok: false, reason: "not_found", message: "This confirmation link is not valid." },
        404,
      );
    }

    const now = new Date().toISOString();
    const courier = submission.fulfillmentMethod === "courier";
    const payload: Record<string, unknown> = { ...(application.payload ?? {}) };

    /*
     * Only an early-stage application moves forward. A KOL editing their
     * delivery details after the product shipped must not drag the pipeline
     * backwards, so a later stage keeps its status and only gains the details.
     */
    const advance = application.status === "New" || application.status === "Reviewing";
    const nextStatus = advance ? "Approved" : application.status;

    payload.status = nextStatus;
    payload.fulfillmentMethod = submission.fulfillmentMethod;
    if (submission.variantId) payload.variantId = submission.variantId;
    if (courier) {
      payload.shippingRecipient = submission.shippingRecipient;
      payload.shippingPhone = submission.shippingPhone;
      payload.shippingAddress = submission.shippingAddress;
    } else {
      payload.pickupStoreId = submission.pickupStoreId;
      payload.pickupPreferredDate = submission.pickupPreferredDate;
    }
    payload.confirmedAt = now;
    payload.termsAcceptedAt = now;
    payload.updatedAt = now;
    if (advance && !payload.approvedAt) payload.approvedAt = now;

    const columns: Record<string, unknown> = {
      status: nextStatus,
      payload,
      fulfillment_method: submission.fulfillmentMethod,
      confirmed_at: now,
      terms_accepted_at: now,
      updated_at: now,
    };
    if (courier) {
      columns.shipping_recipient = submission.shippingRecipient;
      columns.shipping_phone = submission.shippingPhone;
      columns.shipping_address = submission.shippingAddress;
    } else {
      // The store id itself lives in the payload, which was just rebuilt.
      columns.pickup_preferred_date = submission.pickupPreferredDate;
    }

    await patch(config, "applications", { id: "eq." + application.id }, columns);

    /*
     * Prefill next time. The creator record keeps the address just given, and
     * picks up the phone number only when it has none — this must never
     * overwrite a WhatsApp number the marketing team already uses.
     */
    if (courier && submission.shippingAddress) {
      await patch(
        config,
        "kol_profiles",
        { entity_id: "eq." + application.kol_entity_id },
        { shipping_address: submission.shippingAddress },
      );

      if (submission.shippingPhone) {
        const entityRows = (await select(
          config,
          restPath("crm_entities", {
            id: "eq." + application.kol_entity_id,
            select: "id,whatsapp",
            limit: "1",
          }),
        )) as EntityRow[];
        const entity = entityRows[0];
        if (entity && !(entity.whatsapp ?? "").trim()) {
          await patch(
            config,
            "crm_entities",
            { id: "eq." + application.kol_entity_id },
            { whatsapp: submission.shippingPhone, updated_at: now },
          );
        }
      }
    }

    return jsonResponse(
      {
        ok: true,
        application: {
          id: application.id,
          status: nextStatus,
          outreachTier: application.outreach_tier,
          variantId: readString(payload.variantId),
          pickupStoreId: readString(payload.pickupStoreId),
          fulfillmentMethod: submission.fulfillmentMethod,
          shippingRecipient: courier ? submission.shippingRecipient : null,
          shippingPhone: courier ? submission.shippingPhone : null,
          shippingAddress: courier ? submission.shippingAddress : null,
          pickupPreferredDate: courier ? null : submission.pickupPreferredDate,
          confirmedAt: now,
          termsAcceptedAt: now,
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
