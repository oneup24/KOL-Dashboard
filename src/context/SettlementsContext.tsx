import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useApplications } from "@/context/ApplicationsContext";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { seedSettlements } from "@/data/seedSettlements";
import { SETTLEMENTS_KEY } from "@/lib/localData";
import { isSupabaseConfigured } from "@/lib/supabase";
import { createWorkspaceRepo } from "@/services/supabaseRepo";
import { reportSyncIssue, useActiveWorkspaceId } from "@/lib/workspaceStore";
import {
  applySettlementEdit,
  directionFor,
  payoutDueDate,
  type EditableSettlementFields,
} from "@/utils/settlementRules";
import type {
  Application,
  Campaign,
  CrmEntityType,
  Kol,
  SettlementCategory,
  SettlementRecord,
} from "@/types";

const STORAGE_KEY = SETTLEMENTS_KEY;




export interface NewSettlementInput {
  category: SettlementCategory;
  entityType: CrmEntityType;
  entityId: string;
  entityName: string;
  description: string;
  amountHkd: number;
  referenceId?: string;
  dueDate?: string;
  notes?: string;
}

export interface KolSettlementInput {
  application: Application;
  campaign: Campaign;
  kol: Kol;
}

interface SettlementsContextValue {
  settlements: SettlementRecord[];
  createSettlement: (input: NewSettlementInput) => SettlementRecord;
  /**
   * Raises a settlement that is already approved and locked, in one write.
   *
   * For records that must never exist in any other state — a client invoice
   * derived from a commerce order is final the moment it is raised.
   */
  createLockedSettlement: (
    input: NewSettlementInput,
    approvedBy?: string,
  ) => SettlementRecord;
  updateSettlement: (id: string, partial: EditableSettlementFields) => void;
  approveSettlement: (id: string, approvedBy?: string) => void;
  lockSettlement: (id: string) => void;
  markSyncedToXero: (id: string, xeroRef?: string) => void;
  markPaid: (id: string) => void;
  createKolSettlementFromApplication: (
    input: KolSettlementInput,
  ) => SettlementRecord;
  generateMonthlyStaffPayouts: (month: string) => SettlementRecord[];
  getById: (id: string) => SettlementRecord | undefined;
  getByReference: (referenceId: string) => SettlementRecord | undefined;
}

const SettlementsContext = createContext<SettlementsContextValue | null>(null);

/** Settlement id — "SET-20261210-A1B2". */
const generateSettlementId = (): string => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `SET-${stamp}-${rand}`;
};

/**
 * Reads the ledger out of localStorage. Anything unreadable or malformed
 * falls back to the seed records.
 */
const loadSettlements = (): SettlementRecord[] => {
  if (typeof window === "undefined") return seedSettlements;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return seedSettlements;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return seedSettlements;
    const valid = parsed.filter(
      (item): item is SettlementRecord =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as SettlementRecord).id === "string" &&
        typeof (item as SettlementRecord).amountHkd === "number" &&
        typeof (item as SettlementRecord).status === "string",
    );
    return valid.length > 0 ? valid : seedSettlements;
  } catch {
    return seedSettlements;
  }
};



export const SettlementsProvider = ({ children }: { children: ReactNode }) => {
  // In multi-tenant mode the database holds the ledger — the local copy
  // is never shown.
  const [settlements, setSettlements] = useState<SettlementRecord[]>(
    isSupabaseConfigured ? [] : loadSettlements,
  );
  const { getByType } = useCrmEntities();
  const { linkSettlement } = useApplications();
  const activeWorkspaceId = useActiveWorkspaceId();
  const repo = useMemo(
    () =>
      isSupabaseConfigured && activeWorkspaceId
        ? createWorkspaceRepo(activeWorkspaceId)
        : null,
    [activeWorkspaceId],
  );

  /**
   * Writes a settlement transition through to the database.
   *
   * The local state moves first — the UI never waits for the network —
   * and the write follows. A failure is surfaced in the dashboard rather
   * than swallowed.
   */
  const persistSettlement = useCallback(
    (id: string, change: (s: SettlementRecord) => SettlementRecord) => {
      if (!repo) return;
      const current = settlements.find((s) => s.id === id);
      if (!current) return;
      void repo.saveSettlement(change(current)).catch((err: unknown) => {
        reportSyncIssue(
          "settlements",
          err instanceof Error ? err.message : "Could not save the settlement.",
        );
      });
    },
    [repo, settlements],
  );

  // Persist every change — the ledger is the marketer's working copy.
  useEffect(() => {
    // The database is the system of record in multi-tenant mode, so
    // nothing tenant-shaped is written to this browser's storage.
    if (isSupabaseConfigured) return;
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settlements));
    } catch {
      // Storage full or blocked — the session still works in memory.
    }
  }, [settlements]);

  // Hydrate from the workspace database. The local mode keeps using the
  // seed records and the local copy.
  useEffect(() => {
    if (!repo) {
      if (isSupabaseConfigured) setSettlements([]);
      return;
    }
    let cancelled = false;
    void repo
      .loadSettlements()
      .then((rows) => {
        if (!cancelled) setSettlements(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        reportSyncIssue(
          "settlements",
          err instanceof Error ? err.message : "Could not load the settlements ledger.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  const createSettlement = useCallback(
    (input: NewSettlementInput): SettlementRecord => {
      const now = new Date().toISOString();
      const created: SettlementRecord = {
        id: generateSettlementId(),
        category: input.category,
        direction: directionFor(input.category),
        entityType: input.entityType,
        entityId: input.entityId,
        entityName: input.entityName.trim(),
        referenceId: input.referenceId,
        description: input.description.trim(),
        amountHkd: input.amountHkd,
        currency: "HKD",
        dueDate: input.dueDate,
        status: "draft",
        createdAt: now,
        notes: input.notes?.trim() || undefined,
      };
      setSettlements((prev) => [created, ...prev]);
      if (repo) {
        void repo.saveSettlement(created).catch((err: unknown) => {
          reportSyncIssue(
            "settlements",
            err instanceof Error ? err.message : "Could not save the settlement.",
          );
        });
      }
      return created;
    },
    [repo],
  );

  /**
   * Creates a settlement straight into the locked state.
   *
   * The draft -> approved -> locked walk is three separate writes, so a
   * caller that needs the end state immediately would otherwise persist three
   * rows and leave the ledger briefly showing an editable draft. Here the
   * record is built complete and saved once.
   */
  const createLockedSettlement = useCallback(
    (input: NewSettlementInput, approvedBy = "Commerce order"): SettlementRecord => {
      const now = new Date().toISOString();
      const created: SettlementRecord = {
        id: generateSettlementId(),
        category: input.category,
        direction: directionFor(input.category),
        entityType: input.entityType,
        entityId: input.entityId,
        entityName: input.entityName.trim(),
        referenceId: input.referenceId,
        description: input.description.trim(),
        amountHkd: input.amountHkd,
        currency: "HKD",
        dueDate: input.dueDate,
        status: "locked",
        createdAt: now,
        approvedAt: now,
        approvedBy,
        lockedAt: now,
        notes: input.notes?.trim() || undefined,
      };
      setSettlements((prev) => [created, ...prev]);
      if (repo) {
        void repo.saveSettlement(created).catch((err: unknown) => {
          reportSyncIssue(
            "settlements",
            err instanceof Error ? err.message : "Could not save the settlement.",
          );
        });
      }
      return created;
    },
    [repo],
  );

  const updateSettlement = useCallback(
    (id: string, partial: EditableSettlementFields) => {
      setSettlements((prev) =>
        prev.map((s) => (s.id === id ? applySettlementEdit(s, partial) : s)),
      );
      persistSettlement(id, (s) => applySettlementEdit(s, partial));
    },
    [persistSettlement],
  );

  const approveSettlement = useCallback(
    (id: string, approvedBy = "Boss") => {
      const now = new Date().toISOString();
      setSettlements((prev) =>
        prev.map((s) =>
          s.id === id && s.status === "draft"
            ? { ...s, status: "approved", approvedAt: now, approvedBy }
            : s,
        ),
      );
      persistSettlement(id, (s) =>
        s.status === "draft"
          ? { ...s, status: "approved", approvedAt: now, approvedBy }
          : s,
      );
    },
    [persistSettlement],
  );

  const lockSettlement = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      setSettlements((prev) =>
        prev.map((s) =>
          s.id === id && s.status === "approved"
            ? { ...s, status: "locked", lockedAt: now }
            : s,
        ),
      );
      persistSettlement(id, (s) =>
        s.status === "approved" ? { ...s, status: "locked", lockedAt: now } : s,
      );
    },
    [persistSettlement],
  );

  /**
   * Marks a locked record as pushed to Xero.
   *
   * No button calls this yet — the Xero integration is a later milestone,
   * so this is the hook that integration will drive. Until then the state
   * is reached by the seed records.
   */
  const markSyncedToXero = useCallback(
    (id: string, xeroRef?: string) => {
      setSettlements((prev) =>
        prev.map((s) =>
          s.id === id && s.status === "locked"
            ? { ...s, status: "synced_to_xero", xeroRef: xeroRef ?? s.xeroRef }
            : s,
        ),
      );
      persistSettlement(id, (s) =>
        s.status === "locked"
          ? { ...s, status: "synced_to_xero", xeroRef: xeroRef ?? s.xeroRef }
          : s,
      );
    },
    [persistSettlement],
  );

  const markPaid = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      setSettlements((prev) =>
        prev.map((s) =>
          s.id === id && (s.status === "locked" || s.status === "synced_to_xero")
            ? { ...s, status: "paid", paidAt: now }
            : s,
          ),
      );
      persistSettlement(id, (s) =>
        s.status === "locked" || s.status === "synced_to_xero"
          ? { ...s, status: "paid", paidAt: now }
          : s,
      );
    },
    [persistSettlement],
  );

  const getById = useCallback(
    (id: string): SettlementRecord | undefined =>
      settlements.find((s) => s.id === id),
    [settlements],
  );

  const getByReference = useCallback(
    (referenceId: string): SettlementRecord | undefined =>
      settlements.find((s) => s.referenceId === referenceId),
    [settlements],
  );

  /**
   * Raises a KOL payout draft against an application. One settlement per
   * application — a second call returns the record that already exists
   * rather than raising a duplicate.
   */
  const createKolSettlementFromApplication = useCallback(
    (input: KolSettlementInput): SettlementRecord => {
      const { application, campaign, kol } = input;
      const existing = settlements.find(
        (s) => s.referenceId === application.id,
      );
      if (existing) {
        linkSettlement(application.id, existing.id);
        return existing;
      }

      const now = new Date().toISOString();
      // A flat fee is known up front. A commission payout depends on what
      // the KOL actually sells, so the draft starts at zero and the
      // founder fills in the real figure before approving it.
      const flatFee = campaign.feePerKol > 0;
      const description = flatFee
        ? `${campaign.name} — flat fee`
        : campaign.feeModel === "commission"
          ? `${campaign.name} — commission payout (${campaign.commissionPct}% per sale)`
          : `${campaign.name} — KOL fee`;
      const created: SettlementRecord = {
        id: generateSettlementId(),
        category: "kol_payout",
        direction: "out",
        entityType: "kol",
        entityId: String(kol.id),
        entityName: kol.name,
        referenceId: application.id,
        description,
        amountHkd: flatFee ? campaign.feePerKol : 0,
        currency: "HKD",
        status: "draft",
        createdAt: now,
      };
      setSettlements((prev) => [created, ...prev]);
      if (repo) {
        void repo.saveSettlement(created).catch((err: unknown) => {
          reportSyncIssue(
            "settlements",
            err instanceof Error ? err.message : "Could not save the settlement.",
          );
        });
      }
      linkSettlement(application.id, created.id);
      return created;
    },
    [linkSettlement, repo, settlements],
  );

  /**
   * Raises one payout draft per active staff member with a monthly base
   * amount. Deduplicated by entity + month, so running it twice for the
   * same month never doubles a payout.
   */
  const generateMonthlyStaffPayouts = useCallback(
    (month: string): SettlementRecord[] => {
      const staff = getByType("staff").filter((e) => e.status === "active");
      const now = new Date().toISOString();
      const created: SettlementRecord[] = [];

      for (const person of staff) {
        const amount = person.payoutDetails?.monthlyBaseAmount ?? 0;
        if (amount <= 0) continue;
        const already = settlements.some(
          (s) => s.entityId === person.id && s.referenceId === month,
        );
        if (already) continue;
        created.push({
          id: generateSettlementId(),
          category: "staff_payout",
          direction: "out",
          entityType: "staff",
          entityId: person.id,
          entityName: person.name,
          referenceId: month,
          description: `${month} monthly payout`,
          amountHkd: amount,
          currency: "HKD",
          dueDate: payoutDueDate(month, person.payoutDetails?.payoutDayOfMonth),
          status: "draft",
          createdAt: now,
        });
      }

      if (created.length > 0) {
        setSettlements((prev) => [...created, ...prev]);
        if (repo) {
          for (const settlement of created) {
            void repo.saveSettlement(settlement).catch((err: unknown) => {
              reportSyncIssue(
                "settlements",
                err instanceof Error ? err.message : "Could not save the payout.",
              );
            });
          }
        }
      }
      return created;
    },
    [getByType, repo, settlements],
  );

  const value = useMemo(
    () => ({
      settlements,
      createSettlement,
      createLockedSettlement,
      updateSettlement,
      approveSettlement,
      lockSettlement,
      markSyncedToXero,
      markPaid,
      createKolSettlementFromApplication,
      generateMonthlyStaffPayouts,
      getById,
      getByReference,
    }),
    [
      settlements,
      createSettlement,
      createLockedSettlement,
      updateSettlement,
      approveSettlement,
      lockSettlement,
      markSyncedToXero,
      markPaid,
      createKolSettlementFromApplication,
      generateMonthlyStaffPayouts,
      getById,
      getByReference,
    ],
  );

  return (
    <SettlementsContext.Provider value={value}>
      {children}
    </SettlementsContext.Provider>
  );
};

export const useSettlements = (): SettlementsContextValue => {
  const ctx = useContext(SettlementsContext);
  if (!ctx) {
    throw new Error("useSettlements must be used within a SettlementsProvider");
  }
  return ctx;
};