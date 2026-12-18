import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { seedSalesCampaigns } from "@/data/seedSalesCampaigns";
import { isSupabaseConfigured } from "@/lib/supabase";
import { reportSyncIssue, useActiveWorkspaceId } from "@/lib/workspaceStore";
import { createWorkspaceRepo } from "@/services/supabaseRepo";
import type {
  CrmEntity,
  SalesCampaign,
  SalesCampaignStage,
  SalesPoolEntry,
} from "@/types";

const STORAGE_KEY = "legionone_sales_campaigns_v1";

export interface NewSalesCampaignInput {
  name: string;
  productFocus: string;
  pitchDeckUrl?: string;
  owner: string;
  status: "Active" | "Planning" | "Completed";
}

/** What a caller may change on one pool entry in a single call. */
export type SalesPoolEntryPatch = Partial<
  Pick<SalesPoolEntry, "stage" | "quotedAmountHkd" | "notes">
>;

interface SalesCampaignsContextValue {
  /** Every sales campaign, newest first. */
  salesCampaigns: SalesCampaign[];
  /** Raises a new campaign with an empty pool. */
  createSalesCampaign: (input: NewSalesCampaignInput) => SalesCampaign;
  /** Pulls a CRM client into a campaign pool as a fresh target. */
  addClientToPool: (campaignId: string, client: CrmEntity) => void;
  /** Moves a pool entry one step along the pipeline. */
  advanceClientStage: (campaignId: string, clientEntityId: string) => void;
  /** Changes the stage, quoted value or notes on one pool entry. */
  updatePoolEntry: (
    campaignId: string,
    clientEntityId: string,
    patch: SalesPoolEntryPatch,
  ) => void;
  /** Takes a client back out of a campaign pool. */
  removeClientFromPool: (campaignId: string, clientEntityId: string) => void;
  getSalesCampaignById: (id: string) => SalesCampaign | undefined;
}

const SalesCampaignsContext = createContext<SalesCampaignsContextValue | null>(null);

/** The pipeline a client walks, one step at a time. */
export const SALES_STAGE_ORDER: SalesCampaignStage[] = [
  "Target",
  "Pitch Sent",
  "Interested",
  "Quoted",
  "Confirmed",
];

/**
 * Reads the stored campaigns out of localStorage (local mode only). Anything
 * unreadable or malformed falls back to the seed records, so a corrupted key
 * can never leave the founder with an empty pipeline.
 */
const loadCampaigns = (): SalesCampaign[] => {
  if (typeof window === "undefined") return seedSalesCampaigns;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return seedSalesCampaigns;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return seedSalesCampaigns;
    const valid = parsed.filter(
      (item): item is SalesCampaign =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as SalesCampaign).id === "string" &&
        typeof (item as SalesCampaign).name === "string" &&
        Array.isArray((item as SalesCampaign).pool),
    );
    return valid.length > 0 ? valid : seedSalesCampaigns;
  } catch {
    return seedSalesCampaigns;
  }
};

/** SALES-YYYYMMDD-XXXX — the house id shape for sales records. */
const nextCampaignId = (): string => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return "SALES-" + stamp + "-" + rand;
};

export const SalesCampaignsProvider = ({ children }: { children: ReactNode }) => {
  /*
   * In multi-tenant mode the workspace database is the system of record.
   * The demo seed and localStorage are never used: the list starts empty
   * and hydrates from public.sales_campaigns for the active workspace.
   */
  const [salesCampaigns, setSalesCampaigns] = useState<SalesCampaign[]>(
    isSupabaseConfigured ? [] : loadCampaigns,
  );
  // Synchronous mirror so two actions in the same tick never read stale state.
  const campaignsRef = useRef<SalesCampaign[]>(salesCampaigns);
  const activeWorkspaceId = useActiveWorkspaceId();
  const repo = useMemo(
    () =>
      isSupabaseConfigured && activeWorkspaceId
        ? createWorkspaceRepo(activeWorkspaceId)
        : null,
    [activeWorkspaceId],
  );

  const applyCampaigns = useCallback((next: SalesCampaign[]) => {
    campaignsRef.current = next;
    setSalesCampaigns(next);
  }, []);

  // Persist every change in local mode only. In multi-tenant mode nothing
  // tenant-shaped is written to this browser's storage.
  useEffect(() => {
    if (isSupabaseConfigured) return;
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(salesCampaigns));
    } catch {
      /* storage full or blocked — the session still works in memory */
    }
  }, [salesCampaigns]);

  // Hydrate from the workspace database. The local mode keeps using the
  // seed records and the local copy; signing out clears the tenant state.
  useEffect(() => {
    if (!repo) {
      if (isSupabaseConfigured) applyCampaigns([]);
      return;
    }
    let cancelled = false;
    void repo
      .loadSalesCampaigns()
      .then((rows) => {
        if (!cancelled) applyCampaigns(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        reportSyncIssue(
          "sales_campaigns",
          err instanceof Error ? err.message : "Could not load the sales campaigns.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [repo, applyCampaigns]);

  const persist = useCallback(
    (campaign: SalesCampaign) => {
      if (!repo) return;
      void repo.saveSalesCampaign(campaign).catch((err: unknown) => {
        reportSyncIssue(
          "sales_campaigns",
          err instanceof Error ? err.message : "Could not save the sales campaign.",
        );
      });
    },
    [repo],
  );

  /** Replaces one campaign in state and pushes the whole row to the database. */
  const replaceCampaign = useCallback(
    (updated: SalesCampaign) => {
      applyCampaigns(
        campaignsRef.current.map((campaign) =>
          campaign.id === updated.id ? updated : campaign,
        ),
      );
      persist(updated);
    },
    [applyCampaigns, persist],
  );

  const createSalesCampaign = useCallback(
    (input: NewSalesCampaignInput): SalesCampaign => {
      const now = new Date().toISOString();
      const created: SalesCampaign = {
        id: nextCampaignId(),
        name: input.name.trim(),
        productFocus: input.productFocus.trim(),
        pitchDeckUrl: input.pitchDeckUrl?.trim() || undefined,
        owner: input.owner.trim(),
        status: input.status,
        pool: [],
        createdAt: now,
        updatedAt: now,
      };
      applyCampaigns([created, ...campaignsRef.current]);
      persist(created);
      return created;
    },
    [applyCampaigns, persist],
  );

  const addClientToPool = useCallback(
    (campaignId: string, client: CrmEntity) => {
      const campaign = campaignsRef.current.find((c) => c.id === campaignId);
      if (!campaign) return;
      // A client is pulled in once: the pool is a set of people, not a log.
      if (campaign.pool.some((entry) => entry.clientEntityId === client.id)) return;
      const now = new Date().toISOString();
      const entry: SalesPoolEntry = {
        clientEntityId: client.id,
        clientName: client.name,
        stage: "Target",
        addedAt: now,
      };
      replaceCampaign({
        ...campaign,
        pool: [...campaign.pool, entry],
        updatedAt: now,
      });
    },
    [replaceCampaign],
  );

  const advanceClientStage = useCallback(
    (campaignId: string, clientEntityId: string) => {
      const campaign = campaignsRef.current.find((c) => c.id === campaignId);
      if (!campaign) return;
      let advanced = false;
      const pool = campaign.pool.map((entry) => {
        if (entry.clientEntityId !== clientEntityId) return entry;
        const index = SALES_STAGE_ORDER.indexOf(entry.stage);
        // Confirmed is the end of the pipeline — a confirmed client stays put.
        if (index < 0 || index >= SALES_STAGE_ORDER.length - 1) return entry;
        advanced = true;
        return { ...entry, stage: SALES_STAGE_ORDER[index + 1] };
      });
      if (!advanced) return;
      replaceCampaign({ ...campaign, pool, updatedAt: new Date().toISOString() });
    },
    [replaceCampaign],
  );

  const updatePoolEntry = useCallback(
    (campaignId: string, clientEntityId: string, patch: SalesPoolEntryPatch) => {
      const campaign = campaignsRef.current.find((c) => c.id === campaignId);
      if (!campaign) return;
      let changed = false;
      const pool = campaign.pool.map((entry) => {
        if (entry.clientEntityId !== clientEntityId) return entry;
        changed = true;
        return { ...entry, ...patch };
      });
      if (!changed) return;
      replaceCampaign({ ...campaign, pool, updatedAt: new Date().toISOString() });
    },
    [replaceCampaign],
  );

  const removeClientFromPool = useCallback(
    (campaignId: string, clientEntityId: string) => {
      const campaign = campaignsRef.current.find((c) => c.id === campaignId);
      if (!campaign) return;
      if (!campaign.pool.some((entry) => entry.clientEntityId === clientEntityId)) {
        return;
      }
      replaceCampaign({
        ...campaign,
        pool: campaign.pool.filter((entry) => entry.clientEntityId !== clientEntityId),
        updatedAt: new Date().toISOString(),
      });
    },
    [replaceCampaign],
  );

  const getSalesCampaignById = useCallback(
    (id: string): SalesCampaign | undefined =>
      salesCampaigns.find((campaign) => campaign.id === id),
    [salesCampaigns],
  );

  const value = useMemo(
    () => ({
      salesCampaigns,
      createSalesCampaign,
      addClientToPool,
      advanceClientStage,
      updatePoolEntry,
      removeClientFromPool,
      getSalesCampaignById,
    }),
    [
      salesCampaigns,
      createSalesCampaign,
      addClientToPool,
      advanceClientStage,
      updatePoolEntry,
      removeClientFromPool,
      getSalesCampaignById,
    ],
  );

  return (
    <SalesCampaignsContext.Provider value={value}>
      {children}
    </SalesCampaignsContext.Provider>
  );
};

export const useSalesCampaigns = (): SalesCampaignsContextValue => {
  const ctx = useContext(SalesCampaignsContext);
  if (!ctx) {
    throw new Error("useSalesCampaigns must be used within a SalesCampaignsProvider");
  }
  return ctx;
};
