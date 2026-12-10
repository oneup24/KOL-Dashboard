
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCampaigns } from "@/context/CampaignsContext";
import { useSheets } from "@/context/SheetsContext";
import { isSupabaseConfigured } from "@/lib/supabase";
import { fetchPublicCampaign } from "@/services/publicApi";
import { parsePublicCampaign, toPublicCampaign } from "@/utils/publicCampaign";
import type { PublicCampaign } from "@/types";

/**
 * How the public share link resolves its campaign.
 *
 * - `loading`  — still fetching
 * - `error`    — the server could not be reached
 * - `missing`  — there is no such campaign (or the link expired)
 * - `ready`    — the campaign is here
 */
export type PublicCampaignState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "missing" }
  | { status: "ready"; campaign: PublicCampaign };

/**
 * Resolves the campaign behind a public share link.
 *
 * Local mode reads the shared campaign model — the seed campaigns and
 * the Google Sheet. Supabase mode asks the `public-campaign` Edge
 * Function for the sanitised view, so the page never sees a budget, a fee
 * number or an internal note, and it never touches the database itself.
 */
export const usePublicCampaign = (
  slug: string | undefined,
): { state: PublicCampaignState; retry: () => void } => {
  const { getBySlug } = useCampaigns();
  const { enabled, snapshot, status } = useSheets();
  const [remote, setRemote] = useState<PublicCampaignState>({ status: "loading" });
  const [attempt, setAttempt] = useState<number>(0);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // Supabase mode: the sanitised campaign comes from the server.
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    if (!slug) {
      setRemote({ status: "missing" });
      return;
    }
    let cancelled = false;
    setRemote({ status: "loading" });
    void fetchPublicCampaign(slug).then((response) => {
      if (cancelled) return;
      if (response.status === 404) {
        setRemote({ status: "missing" });
        return;
      }
      if (!response.ok) {
        setRemote({ status: "error" });
        return;
      }
      const campaign = parsePublicCampaign(response.body);
      setRemote(campaign ? { status: "ready", campaign } : { status: "missing" });
    });
    return () => {
      cancelled = true;
    };
  }, [slug, attempt]);

  const localCampaign = !isSupabaseConfigured && slug ? getBySlug(slug) : undefined;

  const state = useMemo<PublicCampaignState>(() => {
    if (isSupabaseConfigured) return remote;

    /*
     * The campaign list is hydrated from the sheet, so on a cold load the
     * app is still fetching when the page first renders. Without this the
     * page briefly claims the campaign does not exist — a campaign that is
     * really there. The "not found" state only renders once the data has
     * actually arrived.
     */
    if (enabled && !snapshot) {
      return status === "error" ? { status: "error" } : { status: "loading" };
    }
    if (!localCampaign) return { status: "missing" };
    return { status: "ready", campaign: toPublicCampaign(localCampaign) };
  }, [isSupabaseConfigured, remote, enabled, snapshot, status, localCampaign]);

  return { state, retry };
};

export default usePublicCampaign;
