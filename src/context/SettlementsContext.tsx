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
  expenseEntityId,
  payoutDueDate,
  type EditableSettlementFields,
} from "@/utils/settlementRules";
import { breakdownSummary, netPayoutFromBreakdown } from "@/utils/staffPayouts";
import type {
  Application,
  Campaign,
  ExpenseCategory,
  Kol,
  ReviewQuestionReason,
  SettlementCategory,
  SettlementDispute,
  SettlementEntityType,
  SettlementRecord,
  SettlementReviewQuestion,
  SettlementStatus,
} from "@/types";

const STORAGE_KEY = SETTLEMENTS_KEY;




export interface NewSettlementInput {
  category: SettlementCategory;
  entityType: SettlementEntityType;
  entityId: string;
  entityName: string;
  description: string;
  amountHkd: number;
  referenceId?: string;
  dueDate?: string;
  notes?: string;
  verified?: boolean;
  importedFromInbox?: boolean;
  expenseCategory?: ExpenseCategory;
  receiptDate?: string;
}

/** A receipt logged straight as paid from Quick Expense. */
export interface NewExpenseInput {
  entityName: string;
  entityId?: string;
  description: string;
  amountHkd: number;
  expenseCategory: ExpenseCategory;
  receiptDate: string;
  referenceId?: string;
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
  /**
   * Logs an expense receipt that is already paid and verified in one write.
   *
   * Draft expense logging goes through createSettlement; this helper avoids
   * three separate transitions when the founder is simply recording a
   * receipt that has already been paid.
   */
  createPaidExpense: (input: NewExpenseInput) => SettlementRecord;
  updateSettlement: (id: string, partial: EditableSettlementFields) => void;
  /**
   * Toggles the founder's 已核對 tick-box. The database trigger freezes
   * amount/entity/category on locked rows but leaves verified writable.
   */
  toggleSettlementVerified: (id: string, verified: boolean) => void;
  approveSettlement: (id: string, approvedBy?: string) => void;
  lockSettlement: (id: string) => void;
  markSyncedToXero: (id: string, xeroRef?: string) => void;
  markPaid: (id: string) => void;
  createKolSettlementFromApplication: (
    input: KolSettlementInput,
  ) => SettlementRecord;
  generateMonthlyStaffPayouts: (month: string) => SettlementRecord[];
  /**
   * Asks a colleague a question about a draft.
   *
   * The record moves to `needs_info` — still editable, because the money is
   * still being agreed. The question stays on the record, so the ledger
   * keeps a note of what was asked even after it is answered.
   */
  requestSettlementReview: (
    id: string,
    input: { assignee: string; reason: ReviewQuestionReason; note: string },
  ) => void;
  /**
   * Sends a record back to draft once the question has been answered.
   *
   * The question is stamped as resolved rather than deleted — the history
   * of the conversation stays in the ledger.
   */
  resubmitSettlementForApproval: (id: string) => void;
  /** Raises a dispute against an active record. Chasing pauses until it is resolved. */
  flagDispute: (id: string, input: { reason: string; owner: string }) => void;
  /** Closes a dispute. The dispute itself is kept as the record of what happened. */
  resolveDispute: (id: string) => void;
  /**
   * Raises a DRAFT late-payment charge against an overdue invoice.
   *
   * The source invoice is never touched — neither its status nor its
   * amount. The penalty is a separate record the boss has to approve.
   */
  draftPenaltyAdjustment: (sourceId: string) => SettlementRecord | null;
  /**
   * Pulls an approved or locked record back to draft before it reaches Xero.
   *
   * This is the one deliberate step backwards in the ledger, and it stops
   * at the Xero boundary: a synced or paid record is final.
   */
  revertSettlementDraftBeforeXero: (id: string) => void;
  /**
   * Raises the counter-entry for a credit note against a synced or paid
   * record. It is a draft until the boss approves and locks it.
   */
  createCreditNoteFromSettlement: (sourceId: string) => SettlementRecord | null;
  getById: (id: string) => SettlementRecord | undefined;
  getByReference: (referenceId: string) => SettlementRecord | undefined;
}

const SettlementsContext = createContext<SettlementsContextValue | null>(null);

/**
 * The statuses that can still carry a dispute.
 *
 * A paid record is closed — the money has changed hands and nothing about
 * it is still in question.
 */
const DISPUTEABLE_STATUSES: SettlementStatus[] = [
  "draft",
  "needs_info",
  "approved",
  "locked",
  "synced_to_xero",
];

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
        verified: input.verified ?? false,
        importedFromInbox: input.importedFromInbox ?? false,
        expenseCategory: input.expenseCategory,
        receiptDate: input.receiptDate,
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
        verified: input.verified ?? false,
        importedFromInbox: input.importedFromInbox ?? false,
        expenseCategory: input.expenseCategory,
        receiptDate: input.receiptDate,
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

  /**
   * Logs an already-paid expense receipt in a single write.
   *
   * A paid receipt is final and verified at the moment it is recorded, so it
   * is created complete rather than being walked through three statuses.
   */
  const createPaidExpense = useCallback(
    (input: NewExpenseInput): SettlementRecord => {
      const now = new Date().toISOString();
      const created: SettlementRecord = {
        id: generateSettlementId(),
        category: "general_expense",
        direction: directionFor("general_expense"),
        entityType: "expense",
        entityId: input.entityId?.trim() || expenseEntityId(input.entityName),
        entityName: input.entityName.trim(),
        referenceId: input.referenceId?.trim() || undefined,
        description: input.description.trim() || "General expense",
        amountHkd: input.amountHkd,
        currency: "HKD",
        status: "paid",
        verified: true,
        importedFromInbox: false,
        expenseCategory: input.expenseCategory,
        receiptDate: input.receiptDate,
        createdAt: now,
        approvedAt: now,
        approvedBy: "Quick expense",
        lockedAt: now,
        paidAt: now,
        notes: input.notes?.trim() || undefined,
      };
      setSettlements((prev) => [created, ...prev]);
      if (repo) {
        void repo.saveSettlement(created).catch((err: unknown) => {
          reportSyncIssue(
            "settlements",
            err instanceof Error ? err.message : "Could not save the expense.",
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

  const toggleSettlementVerified = useCallback(
    (id: string, verified: boolean) => {
      setSettlements((prev) =>
        prev.map((s) => (s.id === id ? { ...s, verified } : s)),
      );
      persistSettlement(id, (s) => ({ ...s, verified }));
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

  /**
   * Asks a colleague a question about a draft.
   *
   * The record moves to `needs_info`, which stays editable — the money is
   * still being agreed, so nothing is frozen. The question is kept on the
   * record, so the ledger still shows what was asked after it is answered.
   */
  const requestSettlementReview = useCallback(
    (
      id: string,
      input: { assignee: string; reason: ReviewQuestionReason; note: string },
    ) => {
      const now = new Date().toISOString();
      const question: SettlementReviewQuestion = {
        assignee: input.assignee.trim(),
        reason: input.reason,
        note: input.note.trim(),
        askedAt: now,
      };
      setSettlements((prev) =>
        prev.map((s) =>
          s.id === id && s.status === "draft"
            ? { ...s, status: "needs_info", reviewQuestion: question }
            : s,
        ),
      );
      persistSettlement(id, (s) =>
        s.status === "draft"
          ? { ...s, status: "needs_info", reviewQuestion: question }
          : s,
      );
    },
    [persistSettlement],
  );

  /**
   * Sends a record back to draft once the question has been answered.
   *
   * The question is stamped as resolved rather than deleted — the history
   * of what was asked stays in the ledger.
   */
  const resubmitSettlementForApproval = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      setSettlements((prev) =>
        prev.map((s) => {
          if (s.id !== id || s.status !== "needs_info") return s;
          const next: SettlementRecord = { ...s, status: "draft" };
          if (s.reviewQuestion) {
            next.reviewQuestion = { ...s.reviewQuestion, resolvedAt: now };
          }
          return next;
        }),
      );
      persistSettlement(id, (s) => {
        if (s.status !== "needs_info") return s;
        const next: SettlementRecord = { ...s, status: "draft" };
        if (s.reviewQuestion) {
          next.reviewQuestion = { ...s.reviewQuestion, resolvedAt: now };
        }
        return next;
      });
    },
    [persistSettlement],
  );

  /**
   * Raises a dispute against an active record.
   *
   * A disputed invoice is in question, so the reminder is paused until the
   * dispute is resolved — chasing a client over money that may not be owed
   * does more harm than a late payment.
   */
  const flagDispute = useCallback(
    (id: string, input: { reason: string; owner: string }) => {
      const now = new Date().toISOString();
      const dispute: SettlementDispute = {
        isDisputed: true,
        reason: input.reason.trim(),
        owner: input.owner.trim(),
        flaggedAt: now,
      };
      setSettlements((prev) =>
        prev.map((s) =>
          s.id === id && DISPUTEABLE_STATUSES.includes(s.status)
            ? { ...s, dispute }
            : s,
        ),
      );
      persistSettlement(id, (s) =>
        DISPUTEABLE_STATUSES.includes(s.status) ? { ...s, dispute } : s,
      );
    },
    [persistSettlement],
  );

  /**
   * Closes a dispute.
   *
   * The dispute object is kept — its reason, its owner and when it was
   * raised — so the ledger keeps the history of the argument.
   */
  const resolveDispute = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      setSettlements((prev) =>
        prev.map((s) => {
          if (s.id !== id || !s.dispute || !s.dispute.isDisputed) return s;
          return {
            ...s,
            dispute: { ...s.dispute, isDisputed: false, resolvedAt: now },
          };
        }),
      );
      persistSettlement(id, (s) => {
        if (!s.dispute || !s.dispute.isDisputed) return s;
        return {
          ...s,
          dispute: { ...s.dispute, isDisputed: false, resolvedAt: now },
        };
      });
    },
    [persistSettlement],
  );

  /**
   * Raises a DRAFT late-payment charge against an overdue invoice.
   *
   * The source invoice is never touched — neither its status nor its
   * amount. The penalty is a separate record that the boss has to approve,
   * so a late fee never changes a number the client has already seen.
   */
  const draftPenaltyAdjustment = useCallback(
    (sourceId: string): SettlementRecord | null => {
      const source = settlements.find((s) => s.id === sourceId);
      const risk = source?.penaltyRisk;
      if (!source || !risk || !risk.detected || risk.suggestedFeeHkd <= 0) {
        return null;
      }

      const now = new Date().toISOString();
      const created: SettlementRecord = {
        id: generateSettlementId(),
        category: source.category,
        direction: source.direction,
        entityType: source.entityType,
        entityId: source.entityId,
        entityName: source.entityName,
        amountHkd: risk.suggestedFeeHkd,
        currency: "HKD",
        dueDate: source.dueDate,
        status: "draft",
        referenceId: source.id,
        description: `Late payment penalty — ${source.description}`,
        notes: `Drafted by Ultimate PA from the payment-term penalty risk on ${source.id}. ${risk.summary}`,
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
      return created;
    },
    [repo, settlements],
  );

  /**
   * Pulls an approved or locked record back to draft before it reaches Xero.
   *
   * This is the one deliberate step backwards in the ledger, and it stops
   * at the Xero boundary: once a record is synced or paid it is final, and
   * this action leaves those records completely untouched.
   */
  const revertSettlementDraftBeforeXero = useCallback(
    (id: string) => {
      setSettlements((prev) =>
        prev.map((s) =>
          s.id === id && (s.status === "approved" || s.status === "locked")
            ? {
                ...s,
                status: "draft",
                approvedAt: undefined,
                approvedBy: undefined,
                lockedAt: undefined,
              }
            : s,
        ),
      );
      persistSettlement(id, (s) =>
        s.status === "approved" || s.status === "locked"
          ? {
              ...s,
              status: "draft",
              approvedAt: undefined,
              approvedBy: undefined,
              lockedAt: undefined,
            }
          : s,
      );
    },
    [persistSettlement],
  );

  /**
   * Raises the counter-entry for a credit note against a synced or paid
   * record. The direction is flipped so the ledger nets out, and it stays
   * a draft until the boss approves and locks it.
   */
  const createCreditNoteFromSettlement = useCallback(
    (sourceId: string): SettlementRecord | null => {
      const source = settlements.find((s) => s.id === sourceId);
      if (!source) return null;
      if (source.status !== "synced_to_xero" && source.status !== "paid") {
        return null;
      }

      const now = new Date().toISOString();
      const created: SettlementRecord = {
        id: generateSettlementId(),
        category: source.category,
        direction: source.direction === "in" ? "out" : "in",
        entityType: source.entityType,
        entityId: source.entityId,
        entityName: source.entityName,
        amountHkd: source.amountHkd,
        currency: "HKD",
        dueDate: source.dueDate,
        status: "draft",
        creditNoteOf: source.id,
        referenceId: source.id,
        description: `Credit Note for ${source.id}`,
        notes: `Counter-entry for ${source.id}. Approve and lock to post.`,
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
      return created;
    },
    [repo, settlements],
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
   * Raises one payout draft per active staff member.
   *
   * When a staff record carries an itemised breakdown, the payout is built
   * from it: gross pay less the employee contribution the boss or the CPA
   * recorded, with the breakdown copied onto the settlement so the boss can
   * see every line before approving it. Without a breakdown it falls back to
   * the simple monthly amount.
   *
   * Deduplicated by entity + month, so running it twice for the same month
   * never doubles a payout.
   */
  const generateMonthlyStaffPayouts = useCallback(
    (month: string): SettlementRecord[] => {
      const staff = getByType("staff").filter((e) => e.status === "active");
      const now = new Date().toISOString();
      const created: SettlementRecord[] = [];

      for (const person of staff) {
        const breakdown = person.staffPayoutBreakdown;
        /*
         * The breakdown wins when it exists. Every figure inside it is a
         * manual operational value the founder or the CPA entered — nothing
         * here is derived from a statutory rule, and this app does not
         * calculate MPF, contribution caps or continuous-contract entitlements.
         */
        const amount = breakdown
          ? netPayoutFromBreakdown(breakdown)
          : (person.payoutDetails?.monthlyBaseAmount ?? 0);
        if (amount <= 0) continue;
        const already = settlements.some(
          (s) => s.entityId === person.id && s.referenceId === month,
        );
        if (already) continue;
        const summary = breakdown ? breakdownSummary(breakdown) : "";
        created.push({
          id: generateSettlementId(),
          category: "staff_payout",
          direction: "out",
          entityType: "staff",
          entityId: person.id,
          entityName: person.name,
          referenceId: month,
          description: breakdown
            ? `${month} monthly payout — ${summary}`
            : `${month} monthly payout`,
          amountHkd: amount,
          currency: "HKD",
          dueDate: payoutDueDate(month, person.payoutDetails?.payoutDayOfMonth),
          status: "draft",
          createdAt: now,
          itemisedBreakdown: breakdown,
          documentPreview: breakdown
            ? {
                refCode: month,
                title: `${month} — ${person.name} payout statement`,
                lineSummary: summary,
                terms: person.payoutDetails
                  ? `Paid on day ${person.payoutDetails.payoutDayOfMonth ?? 28} of the following month.`
                  : undefined,
              }
            : undefined,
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
      createPaidExpense,
      updateSettlement,
      toggleSettlementVerified,
      approveSettlement,
      lockSettlement,
      markSyncedToXero,
      markPaid,
      createKolSettlementFromApplication,
      generateMonthlyStaffPayouts,
      requestSettlementReview,
      resubmitSettlementForApproval,
      flagDispute,
      resolveDispute,
      draftPenaltyAdjustment,
      revertSettlementDraftBeforeXero,
      createCreditNoteFromSettlement,
      getById,
      getByReference,
    }),
    [
      settlements,
      createSettlement,
      createLockedSettlement,
      createPaidExpense,
      updateSettlement,
      toggleSettlementVerified,
      approveSettlement,
      lockSettlement,
      markSyncedToXero,
      markPaid,
      createKolSettlementFromApplication,
      generateMonthlyStaffPayouts,
      requestSettlementReview,
      resubmitSettlementForApproval,
      flagDispute,
      resolveDispute,
      draftPenaltyAdjustment,
      revertSettlementDraftBeforeXero,
      createCreditNoteFromSettlement,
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