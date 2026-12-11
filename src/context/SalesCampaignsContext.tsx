import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { seedSalesCampaigns } from "@/data/seedSalesCampaigns";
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

interface SalesCampaignsContextValue {
  /** Every sales campaign, newest first. */
  salesCampaigns: SalesCampaign[];
  /** Raises a new campaign with an empty pool. */
  createSalesCampaign: (input: NewSalesCampaignInput) => SalesCampaign;
  /** Pulls a CRM client into a campaign pool as a fresh target. */
  addClientToPool: (campaignId: string, client: CrmEntity) => void;
  /** Moves a pool entry one step along the pipeline. */
  advanceClientStage: (campaignId: string, clientEntityId: string) => void;
  getSalesCampaignById: (id: string) => SalesCampaign | undefined;
}

const SalesCampaignsContext = createContext<SalesCampaignsContextValue | null>(null);

/** The pipeline a client walks, one step at a time. */
const STAGE_ORDER: SalesCampaignStage[] = [
  "Target",
  "Pitch Sent",
  "Interested",
  "Quoted",
];

/**
 * Reads the stored campaigns out of localStorage. Anything unreadable or
 * malformed falls back to the seed records, so a corrupted key can never
 * leave the founder with an empty pipeline.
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
  return `SALES-${stamp}-${rand}`;
};

export const SalesCampaignsProvider = ({ children }: { children: ReactNode }) => {
  // Read once at mount — the founder's working copy lives in this browser.
  const [salesCampaigns, setSalesCampaigns] = useState<SalesCampaign[]>(loadCampaigns);

  // Persist every change. The campaigns are the marketer's working copy, so
  // the pool survives a refresh.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(salesCampaigns));
    } catch {
      /* storage full or blocked — the session still works in memory */
    }
  }, [salesCampaigns]);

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
      setSalesCampaigns((prev) => [created, ...prev]);
      return created;
    },
    [],
  );

  const addClientToPool = useCallback((campaignId: string, client: CrmEntity) => {
    setSalesCampaigns((prev) =>
      prev.map((campaign) => {
        if (campaign.id !== campaignId) return campaign;
        // A client is pulled in once: the pool is a set of people, not a log.
        if (campaign.pool.some((entry) => entry.clientEntityId === client.id)) {
          return campaign;
        }
        const entry: SalesPoolEntry = {
          clientEntityId: client.id,
          clientName: client.name,
          stage: "Target",
          addedAt: new Date().toISOString(),
        };
        return {
          ...campaign,
          pool: [...campaign.pool, entry],
          updatedAt: new Date().toISOString(),
        };
      }),
    );
  }, []);

  const advanceClientStage = useCallback(
    (campaignId: string, clientEntityId: string) => {
      setSalesCampaigns((prev) =>
        prev.map((campaign) => {
          if (campaign.id !== campaignId) return campaign;
          let advanced = false;
          const pool = campaign.pool.map((entry) => {
            if (entry.clientEntityId !== clientEntityId) return entry;
            const index = STAGE_ORDER.indexOf(entry.stage);
            // Quoted is the end of the pipeline — a quoted client stays quoted.
            if (index < 0 || index >= STAGE_ORDER.length - 1) return entry;
            advanced = true;
            return { ...entry, stage: STAGE_ORDER[index + 1] };
          });
          if (!advanced) return campaign;
          return { ...campaign, pool, updatedAt: new Date().toISOString() };
        }),
      );
    },
    [],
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
      getSalesCampaignById,
    }),
    [
      salesCampaigns,
      createSalesCampaign,
      addClientToPool,
      advanceClientStage,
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
