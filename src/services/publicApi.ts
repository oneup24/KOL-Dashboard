
import { supabaseUrl } from "@/lib/supabase";
import type { Platform } from "@/types";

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
