
import { supabaseUrl } from "@/lib/supabase";
import type {
  CampaignDeliverable,
  CampaignVariant,
  FulfillmentMethod,
  Platform,
  Store,
} from "@/types";

/**
 * The server-side endpoints the public campaign page talks to.
 *
 * These are Edge Functions, not table reads: a KOL applying never touches
 * the database directly, and the response is sanitised server-side so the
 * internal budget, fee and manager fields cannot leak into a share link.
 */

/** The Edge Function gateway, or "" when no project is configured. */
const functionsBase = (): string =>
  supabaseUrl ? `${supabaseUrl}/functions/v1` : "";

export interface PublicApplicationPayload {
  slug: string;
  name: string;
  handle: string;
  platform: Platform;
  /** Free text as typed ("25K") — the server parses it. */
  followers: string;
  whatsapp: string;
  email: string;
  pickupStoreId: string;
  notes?: string;
  /** Answers to the campaign's own questions, keyed by question id. */
  customAnswers?: Record<string, string>;
  /**
   * Invisible honeypot. A real applicant never sees this field and never
   * fills it in; a bot does. The server rejects anything that arrives
   * here with a value.
   */
  website?: string;
}

/** Why an application was refused, as reported by the server. */
export type PublicApplyReason =
  | "not_configured"
  | "network_error"
  | "missing_fields"
  | "spam"
  | "closed"
  | "limit_reached"
  | "blacklisted"
  | "not_found"
  | "conflict"
  | "server_error";

export interface PublicApplyResult {
  ok: boolean;
  applicationId?: string;
  reason?: PublicApplyReason;
}

export interface PublicCampaignResponse {
  ok: boolean;
  status: number;
  body: unknown;
}

/**
 * Fetches the sanitised campaign behind a share link.
 *
 * A 404 is a normal answer (the link expired), not a failure — the caller
 * tells the two apart through `status`.
 */
export const fetchPublicCampaign = async (
  slug: string,
): Promise<PublicCampaignResponse> => {
  const base = functionsBase();
  if (!base) return { ok: false, status: 0, body: null };
  try {
    const response = await fetch(
      `${base}/public-campaign?slug=${encodeURIComponent(slug)}`,
      { headers: { Accept: "application/json" } },
    );
    const body: unknown = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  }
};

/**
 * Submits a public application to the server.
 *
 * The application is written straight into the database by the Edge
 * Function — no marketer's browser needs to be open.
 */
export const submitPublicApplication = async (
  payload: PublicApplicationPayload,
): Promise<PublicApplyResult> => {
  const base = functionsBase();
  if (!base) return { ok: false, reason: "not_configured" };
  try {
    const response = await fetch(`${base}/public-apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await response.json().catch(() => null)) as
      | { ok?: boolean; applicationId?: string; reason?: string }
      | null;
    if (!response.ok) {
      return { ok: false, reason: (body?.reason as PublicApplyReason) ?? "server_error" };
    }
    return { ok: true, applicationId: body?.applicationId };
  } catch {
    return { ok: false, reason: "network_error" };
  }
};

/**
 * The magic-link endpoints.
 *
 * A KOL opening #/confirm/<token> on a phone that has never signed in talks
 * to these two Edge Functions only. The read side returns a sanitised slice
 * of the campaign — no budget, no fee unless the campaign publishes one, no
 * internal notes — and the submit side is the only way a confirmation is
 * written, so the dashboard never has to be open for it.
 */

export interface PublicConfirmApplication {
  id: string;
  status: string;
  outreachTier?: string;
  variantId?: string;
  pickupStoreId?: string;
  fulfillmentMethod?: FulfillmentMethod;
  shippingRecipient?: string;
  shippingPhone?: string;
  shippingAddress?: string;
  pickupPreferredDate?: string;
  confirmedAt?: string;
  termsAcceptedAt?: string;
}

export interface PublicConfirmKol {
  name: string;
  handle: string;
  whatsapp: string;
  shippingAddress: string;
}

export interface PublicConfirmCampaign {
  id: string;
  slug: string;
  name: string;
  productName: string;
  productUrl: string;
  productImage: string;
  deliverables: CampaignDeliverable[];
  variants: CampaignVariant[];
  disclosureText: string;
  feeDisplayEnabled: boolean;
  feeDisplayText: string;
  postStartDate: string;
  postEndDate: string;
  storeIds: string[];
}

export interface PublicConfirmWorkspace {
  brandName: string;
  stores: Store[];
}

/** Everything the confirm page renders, from either mode. */
export interface PublicConfirmData {
  application: PublicConfirmApplication;
  kol: PublicConfirmKol;
  campaign: PublicConfirmCampaign;
  workspace: PublicConfirmWorkspace;
}

/** Why a read or a submit was refused. */
export type PublicConfirmReason =
  | "not_configured"
  | "network_error"
  | "not_found"
  | "missing_token"
  | "terms_required"
  | "invalid_method"
  | "missing_fields"
  | "missing_store"
  | "invalid_json"
  | "server_error";

export interface PublicConfirmFetchResult {
  ok: boolean;
  status: number;
  data?: PublicConfirmData;
  reason?: PublicConfirmReason;
  message?: string;
}

export interface PublicConfirmSubmitInput {
  token: string;
  fulfillmentMethod: FulfillmentMethod;
  variantId?: string;
  shippingRecipient?: string;
  shippingPhone?: string;
  shippingAddress?: string;
  pickupStoreId?: string;
  pickupPreferredDate?: string;
  termsAccepted: boolean;
}

export interface PublicConfirmSubmitResult {
  ok: boolean;
  status: number;
  application?: PublicConfirmApplication;
  reason?: PublicConfirmReason;
  message?: string;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const asString = (value: unknown): string => (typeof value === "string" ? value : "");

const asList = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

const readReason = (body: unknown): PublicConfirmReason | undefined => {
  const reason = asRecord(body).reason;
  return typeof reason === "string" ? (reason as PublicConfirmReason) : undefined;
};

const readMessage = (body: unknown): string | undefined => {
  const message = asRecord(body).message;
  return typeof message === "string" && message ? message : undefined;
};

/** A jsonb store row, filled out to the shape the page renders. */
const readWorkspaceStores = (value: unknown): Store[] =>
  asList<Record<string, unknown>>(value)
    .filter((entry) => typeof entry.id === "string" && typeof entry.name === "string")
    .map((entry) => ({
      id: String(entry.id),
      name: String(entry.name),
      district: asString(entry.district),
      address: asString(entry.address),
      hours: asString(entry.hours),
      phone: asString(entry.phone),
    }));

const optional = (value: string): string | undefined => (value ? value : undefined);

const methodOf = (value: unknown): FulfillmentMethod | undefined => {
  const method = asString(value);
  return method === "courier" || method === "store_pickup" ? method : undefined;
};

const parseApplication = (raw: unknown): PublicConfirmApplication => {
  const app = asRecord(raw);
  return {
    id: asString(app.id),
    status: asString(app.status),
    outreachTier: optional(asString(app.outreachTier)),
    variantId: optional(asString(app.variantId)),
    pickupStoreId: optional(asString(app.pickupStoreId)),
    fulfillmentMethod: methodOf(app.fulfillmentMethod),
    shippingRecipient: optional(asString(app.shippingRecipient)),
    shippingPhone: optional(asString(app.shippingPhone)),
    shippingAddress: optional(asString(app.shippingAddress)),
    pickupPreferredDate: optional(asString(app.pickupPreferredDate)),
    confirmedAt: optional(asString(app.confirmedAt)),
    termsAcceptedAt: optional(asString(app.termsAcceptedAt)),
  };
};

const parseConfirmData = (raw: unknown): PublicConfirmData => {
  const root = asRecord(raw);
  const kol = asRecord(root.kol);
  const campaign = asRecord(root.campaign);
  const workspace = asRecord(root.workspace);
  return {
    application: parseApplication(root.application),
    kol: {
      name: asString(kol.name),
      handle: asString(kol.handle),
      whatsapp: asString(kol.whatsapp),
      shippingAddress: asString(kol.shippingAddress),
    },
    campaign: {
      id: asString(campaign.id),
      slug: asString(campaign.slug),
      name: asString(campaign.name),
      productName: asString(campaign.productName),
      productUrl: asString(campaign.productUrl),
      productImage: asString(campaign.productImage),
      deliverables: asList<CampaignDeliverable>(campaign.deliverables),
      variants: asList<CampaignVariant>(campaign.variants).filter(
        (variant) => typeof variant?.id === "string",
      ),
      disclosureText: asString(campaign.disclosureText),
      feeDisplayEnabled: campaign.feeDisplayEnabled === true,
      feeDisplayText: asString(campaign.feeDisplayText),
      postStartDate: asString(campaign.postStartDate),
      postEndDate: asString(campaign.postEndDate),
      storeIds: asList<unknown>(campaign.storeIds).filter(
        (id): id is string => typeof id === "string",
      ),
    },
    workspace: {
      brandName: asString(workspace.brandName),
      stores: readWorkspaceStores(workspace.stores),
    },
  };
};

/**
 * Resolves a magic-link token to the participant it belongs to.
 *
 * A 404 is a normal answer (the link expired), not a failure — the caller
 * tells the two apart through status and reason.
 */
export const fetchPublicConfirmation = async (
  token: string,
): Promise<PublicConfirmFetchResult> => {
  const base = functionsBase();
  if (!base) return { ok: false, status: 0, reason: "not_configured" };
  try {
    const response = await fetch(
      base + "/public-confirm-read?token=" + encodeURIComponent(token),
      { headers: { Accept: "application/json" } },
    );
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        reason: readReason(body) ?? (response.status === 404 ? "not_found" : "server_error"),
        message: readMessage(body),
      };
    }
    return { ok: true, status: response.status, data: parseConfirmData(body) };
  } catch {
    return { ok: false, status: 0, reason: "network_error" };
  }
};

/** Writes the KOL's confirmation server-side. */
export const submitPublicConfirmation = async (
  input: PublicConfirmSubmitInput,
): Promise<PublicConfirmSubmitResult> => {
  const base = functionsBase();
  if (!base) return { ok: false, status: 0, reason: "not_configured" };
  try {
    const response = await fetch(base + "/public-confirm-submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        reason: readReason(body) ?? "server_error",
        message: readMessage(body),
      };
    }
    return {
      ok: true,
      status: response.status,
      application: parseApplication(asRecord(body).application),
    };
  } catch {
    return { ok: false, status: 0, reason: "network_error" };
  }
};

