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
import { isSupabaseConfigured } from "@/lib/supabase";
import { reportSyncIssue, useActiveWorkspaceId } from "@/lib/workspaceStore";
import { createWorkspaceRepo } from "@/services/supabaseRepo";
import type { MarketingAdRow } from "@/types";

const STORAGE_KEY = "legionone_marketing_ad_rows_v1";

export interface NewAdRowInput {
  parentId?: string;
  period: string;
  channel: string;
  label: string;
  spendHkd: number;
  revenueHkd: number;
  notes?: string;
}

/** What a caller may change on one ad row in a single call. */
export type AdRowPatch = Partial<
  Pick<MarketingAdRow, "period" | "channel" | "label" | "spendHkd" | "revenueHkd" | "notes">
>;

interface AdSpendContextValue {
  /** Every ad spend row — parents and sub-rows — in stable insertion order. */
  adRows: MarketingAdRow[];
  /** Adds a top-level row, or a sub-row when parentId points at a top-level row. */
  addAdRow: (input: NewAdRowInput) => MarketingAdRow;
  /** Changes the editable fields on one row. */
  updateAdRow: (id: string, patch: AdRowPatch) => void;
  /** Removes a row and, when it is a parent, its child sub-rows. */
  deleteAdRow: (id: string) => void;
}

const AdSpendContext = createContext<AdSpendContextValue | null>(null);

/**
 * Reads the stored ad rows out of localStorage (local mode only).
 *
 * Unlike the sales campaigns, the tracker starts empty: there is no seed
 * ledger to fall back to, and a malformed key simply reads as no rows.
 */
const loadAdRows = (): MarketingAdRow[] => {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const rows: MarketingAdRow[] = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const record = item as Partial<MarketingAdRow>;
      if (typeof record.id !== "string" || typeof record.label !== "string") continue;
      const spend = Number(record.spendHkd ?? 0);
      const revenue = Number(record.revenueHkd ?? 0);
      rows.push({
        id: record.id,
        parentId: typeof record.parentId === "string" && record.parentId ? record.parentId : undefined,
        period: typeof record.period === "string" ? record.period : "",
        channel: typeof record.channel === "string" ? record.channel : "",
        label: record.label,
        spendHkd: Number.isFinite(spend) ? spend : 0,
        revenueHkd: Number.isFinite(revenue) ? revenue : 0,
        notes: typeof record.notes === "string" && record.notes ? record.notes : undefined,
        createdAt: typeof record.createdAt === "string" ? record.createdAt : new Date().toISOString(),
        updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
      });
    }
    return rows;
  } catch {
    return [];
  }
};

/** AD-YYYYMMDD-XXXX — the house id shape for ad spend rows. */
const nextAdRowId = (): string => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return "AD-" + stamp + "-" + rand;
};

const safeNumber = (value: number | undefined, fallback: number): number => {
  if (value === undefined) return fallback;
  return Number.isFinite(value) ? value : fallback;
};

export const AdSpendProvider = ({ children }: { children: ReactNode }) => {
  /*
   * In multi-tenant mode the workspace database is the system of record:
   * the list starts empty and hydrates from public.marketing_ad_rows for
   * the active workspace. Nothing tenant-shaped is written to localStorage.
   */
  const [adRows, setAdRows] = useState<MarketingAdRow[]>(
    isSupabaseConfigured ? [] : loadAdRows,
  );
  // Synchronous mirror so two actions in the same tick never read stale state.
  const rowsRef = useRef<MarketingAdRow[]>(adRows);
  const activeWorkspaceId = useActiveWorkspaceId();
  const repo = useMemo(
    () =>
      isSupabaseConfigured && activeWorkspaceId
        ? createWorkspaceRepo(activeWorkspaceId)
        : null,
    [activeWorkspaceId],
  );

  const applyRows = useCallback((next: MarketingAdRow[]) => {
    rowsRef.current = next;
    setAdRows(next);
  }, []);

  // Persist every change in local mode only.
  useEffect(() => {
    if (isSupabaseConfigured) return;
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(adRows));
    } catch {
      /* storage full or blocked — the session still works in memory */
    }
  }, [adRows]);

  // Hydrate from the workspace database; signing out clears the tenant state.
  useEffect(() => {
    if (!repo) {
      if (isSupabaseConfigured) applyRows([]);
      return;
    }
    let cancelled = false;
    void repo
      .loadMarketingAdRows()
      .then((rows) => {
        if (!cancelled) applyRows(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        reportSyncIssue(
          "marketing_ad_rows",
          err instanceof Error ? err.message : "Could not load the ad spend rows.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [repo, applyRows]);

  const persist = useCallback(
    (row: MarketingAdRow) => {
      if (!repo) return;
      void repo.saveMarketingAdRow(row).catch((err: unknown) => {
        reportSyncIssue(
          "marketing_ad_rows",
          err instanceof Error ? err.message : "Could not save the ad spend row.",
        );
      });
    },
    [repo],
  );

  const addAdRow = useCallback(
    (input: NewAdRowInput): MarketingAdRow => {
      const now = new Date().toISOString();
      // A sub-row only attaches to an existing top-level row; anything else
      // becomes a top-level row so no row can be orphaned and hidden.
      const parent =
        input.parentId !== undefined
          ? rowsRef.current.find(
              (row) => row.id === input.parentId && row.parentId === undefined,
            )
          : undefined;
      const created: MarketingAdRow = {
        id: nextAdRowId(),
        parentId: parent ? parent.id : undefined,
        period: input.period.trim(),
        channel: input.channel.trim(),
        label: input.label.trim(),
        spendHkd: safeNumber(input.spendHkd, 0),
        revenueHkd: safeNumber(input.revenueHkd, 0),
        notes: input.notes?.trim() || undefined,
        createdAt: now,
        updatedAt: now,
      };
      applyRows([...rowsRef.current, created]);
      persist(created);
      return created;
    },
    [applyRows, persist],
  );

  const updateAdRow = useCallback(
    (id: string, patch: AdRowPatch) => {
      const current = rowsRef.current.find((row) => row.id === id);
      if (!current) return;
      const updated: MarketingAdRow = {
        ...current,
        period: patch.period !== undefined ? patch.period.trim() : current.period,
        channel: patch.channel !== undefined ? patch.channel.trim() : current.channel,
        label: patch.label !== undefined ? patch.label.trim() : current.label,
        spendHkd: safeNumber(patch.spendHkd, current.spendHkd),
        revenueHkd: safeNumber(patch.revenueHkd, current.revenueHkd),
        notes:
          patch.notes !== undefined ? patch.notes.trim() || undefined : current.notes,
        updatedAt: new Date().toISOString(),
      };
      applyRows(rowsRef.current.map((row) => (row.id === id ? updated : row)));
      persist(updated);
    },
    [applyRows, persist],
  );

  const deleteAdRow = useCallback(
    (id: string) => {
      const current = rowsRef.current;
      if (!current.some((row) => row.id === id)) return;
      // Mirror the Postgres on-delete cascade: removing a parent removes its
      // child sub-rows in memory too.
      applyRows(current.filter((row) => row.id !== id && row.parentId !== id));
      if (!repo) return;
      void repo.deleteMarketingAdRow(id).catch((err: unknown) => {
        reportSyncIssue(
          "marketing_ad_rows",
          err instanceof Error ? err.message : "Could not remove the ad spend row.",
        );
      });
    },
    [applyRows, repo],
  );

  const value = useMemo(
    () => ({ adRows, addAdRow, updateAdRow, deleteAdRow }),
    [adRows, addAdRow, updateAdRow, deleteAdRow],
  );

  return <AdSpendContext.Provider value={value}>{children}</AdSpendContext.Provider>;
};

export const useAdSpend = (): AdSpendContextValue => {
  const ctx = useContext(AdSpendContext);
  if (!ctx) {
    throw new Error("useAdSpend must be used within an AdSpendProvider");
  }
  return ctx;
};
