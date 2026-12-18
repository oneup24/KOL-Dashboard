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
import { useCampaigns } from "@/context/CampaignsContext";
import { useKol } from "@/context/KolContext";
import { useSheets } from "@/context/SheetsContext";
import { isSupabaseConfigured } from "@/lib/supabase";
import { createWorkspaceRepo } from "@/services/supabaseRepo";
import { reportSyncIssue, useActiveWorkspaceId } from "@/lib/workspaceStore";
import { isPastDeadline } from "@/components/shared/workflow";
import {
  buildPromoCode,
  isPerKolTemplate,
  promoValueForCampaign,
  randomPromoSuffix,
} from "@/data/promoCode";
import { seedApplications } from "@/data/seedApplications";
import { normaliseHandle } from "@/data/seedKols";
import { stores } from "@/data/stores";
import type {
  Application,
  ApplicationStatus,
  Kol,
  MagicConfirmInput,
  MessageLogEntry,
  OutreachTier,
  Platform,
} from "@/types";

export interface NewApplicationInput {
  campaignId: number;
  name: string;
  handle: string;
  platform: Platform;
  followers: number;
  whatsapp: string;
  email: string;
  pickupStoreId: string;
  variantId?: string;
  notes?: string;
  /** Answers to the campaign's `customQuestions`, keyed by question id. */
  customAnswers?: Record<string, string>;
}

/** What the cockpit needs to put a CRM creator onto a campaign pipeline. */
export interface InviteKolInput {
  campaignId: number;
  kolId: number;
  outreachTier: OutreachTier;
  variantId?: string;
  /**
   * The creator record, when the caller has just created it. Quick-add writes
   * the KOL and the invitation in the same tick, before the KOL context has
   * re-rendered, so looking the id up there would miss — and the invitation
   * would go out with no promo code.
   */
  kol?: Kol;
}

export type ApproveApplicationOptions = Partial<
  Pick<Application, "variantId" | "internalNotes" | "promoCode" | "discountValue" | "notes">
>;

/** Why an application was refused. */
export type ApplicationRejectionReason =
  /** The campaign is closed (not open to applications, or the deadline passed). */
  | "campaign-closed"
  /** The campaign already received its maximum number of applications. */
  | "limit-reached"
  /** The KOL is on the blacklist — no CRM record is created for them. */
  | "blacklisted";

/**
 * The outcome of `addApplication`. A refused application never creates an
 * application record (and never creates a CRM record for a brand-new handle).
 */
export type AddApplicationResult =
  | { created: true; application: Application }
  | { created: false; reason: ApplicationRejectionReason };

interface ApplicationsContextValue {
  applications: Application[];
  newCount: number;
  messageLog: MessageLogEntry[];
  addApplication: (input: NewApplicationInput) => AddApplicationResult;
  updateStatus: (
    id: string,
    status: ApplicationStatus,
    extras?: Partial<Application>,
  ) => void;
  approveApplication: (id: string, opts?: ApproveApplicationOptions) => void;
  rejectApplication: (id: string, reason: string) => void;
  generatePromoCode: (campaignId: number, kolId: number) => string;
  logMessage: (entry: Omit<MessageLogEntry, "id" | "sentAt">) => MessageLogEntry;
  messagesFor: (applicationId: string) => MessageLogEntry[];
  getByCampaign: (campaignId: number) => Application[];
  getById: (id: string) => Application | undefined;
  /** Points the application at the settlement raised against it. */
  linkSettlement: (applicationId: string, settlementId: string) => void;
  /** The application behind a magic-link token, when the token is known. */
  getByConfirmToken: (token: string) => Application | undefined;
  /**
   * Puts a CRM creator onto a campaign pipeline and mints their magic link.
   *
   * Staff-initiated: it bypasses the campaign deadline and the public
   * application cap, because those exist to control inbound applications,
   * not the founder's own outreach. Inviting the same creator twice returns
   * the existing application instead of duplicating it.
   */
  inviteKolToCampaign: (input: InviteKolInput) => Application;
  /**
   * Applies a KOL's magic-link submission.
   *
   * Courier needs a recipient, a phone and an address; store pickup needs a
   * store. A successful submission stamps the confirmation, advances an
   * early-stage application to Approved and writes the address back onto the
   * CRM record so the next link prefills.
   */
  submitMagicConfirmation: (
    token: string,
    input: MagicConfirmInput,
  ) => { ok: boolean; application?: Application; error?: string };
}

const ApplicationsContext = createContext<ApplicationsContextValue | null>(null);

const generateId = (): string => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `APP-${stamp}-${rand}`;
};

const generateLogId = (): string => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `MSG-${stamp}-${rand}`;
};

/**
 * A magic-link token.
 *
 * Short enough to sit in a WhatsApp message, unique against the tokens
already handed out. The caller passes the tokens in use so two applications
minted in the same tick cannot collide.
 */
const makeConfirmToken = (taken: Set<string>): string => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const stamp = Date.now().toString(36).slice(-5);
    const rand = Math.random().toString(36).slice(2, 8);
    const token = "cfm-" + stamp + rand;
    if (!taken.has(token)) return token;
  }
  return "cfm-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
};

/**
 * The demo/static build has no store to mint tokens into. Seed records get a
 * token derived from their own id instead, so a link handed out on one visit
 * still resolves on the next one.
 */
const seedConfirmToken = (id: string): string => "cfm-seed-" + id.toLowerCase();

/** Gives every seed record a magic-link token, leaving any existing one alone. */
const withSeedTokens = (rows: Application[]): Application[] =>
  rows.map((application) =>
    application.confirmToken
      ? application
      : { ...application, confirmToken: seedConfirmToken(application.id) },
  );

/**
 * Workflow timestamp for a status. An existing timestamp is never
 * overwritten — the status transition only fills the gap.
 */
const statusTimestamp = (
  application: Application,
  status: ApplicationStatus,
  now: string,
): Partial<Application> => {
  switch (status) {
    case "Reviewing":
      return application.reviewedAt ? {} : { reviewedAt: now };
    case "Approved":
      return application.approvedAt ? {} : { approvedAt: now };
    case "Product Ready":
      return application.productReadyAt ? {} : { productReadyAt: now };
    case "Picked Up":
      return application.pickedUpAt ? {} : { pickedUpAt: now };
    case "Brief Sent":
      return application.briefSentAt ? {} : { briefSentAt: now };
    case "Content Live":
      return application.contentLiveAt ? {} : { contentLiveAt: now };
    case "Completed":
      return application.completedAt ? {} : { completedAt: now };
    case "Rejected":
      return application.rejectedAt ? {} : { rejectedAt: now };
    default:
      return {};
  }
};

export const ApplicationsProvider = ({ children }: { children: ReactNode }) => {
  // In multi-tenant mode the workspace database holds the applications —
  // the demo seed is never shown.
  const [applications, setApplications] = useState<Application[]>(
    isSupabaseConfigured ? [] : withSeedTokens(seedApplications),
  );
  const [messageLog, setMessageLog] = useState<MessageLogEntry[]>([]);
  const { addKol, updateKol, findByHandle, getById: getKolById, touchLastContacted } =
    useKol();
  const { getById: getCampaignById } = useCampaigns();
  const { snapshot, push } = useSheets();
  const hydrated = useRef(false);
  const activeWorkspaceId = useActiveWorkspaceId();
  const repo = useMemo(
    () =>
      isSupabaseConfigured && activeWorkspaceId
        ? createWorkspaceRepo(activeWorkspaceId)
        : null,
    [activeWorkspaceId],
  );

  // Seed from the sheet once, the first time a snapshot arrives. Later
  // refreshes do not clobber local edits — the sheet is the write target,
  // not a live read loop.
  useEffect(() => {
    if (hydrated.current || !snapshot) return;
    if (snapshot.applications.length > 0) {
      /*
       * Records written before the cockpit existed have no magic-link token.
       * Backfill one per record so every participant has a working link, and
       * push only those rows back — nothing else on the record is touched.
       */
      const tokens = new Set(
        snapshot.applications
          .map((application) => application.confirmToken ?? "")
          .filter(Boolean),
      );
      const backfilled: Application[] = [];
      const rows = snapshot.applications.map((application) => {
        if (application.confirmToken) return application;
        const confirmToken = makeConfirmToken(tokens);
        tokens.add(confirmToken);
        const next = { ...application, confirmToken };
        backfilled.push(next);
        return next;
      });
      setApplications(rows);
      for (const row of backfilled) push("applications", row);
    }
    if (snapshot.messageLog.length > 0) setMessageLog(snapshot.messageLog);
    hydrated.current = true;
  }, [push, snapshot]);

  // Hydrate from the workspace database. The local mode keeps using the
  // sheet and the seed records.
  useEffect(() => {
    if (!repo) {
      if (isSupabaseConfigured) setApplications([]);
      return;
    }
    let cancelled = false;
    void repo
      .loadApplications()
      .then((rows) => {
        if (cancelled) return;
        const tokens = new Set(
          rows.map((application) => application.confirmToken ?? "").filter(Boolean),
        );
        const backfilled: Application[] = [];
        const withTokens = rows.map((application) => {
          if (application.confirmToken) return application;
          const confirmToken = makeConfirmToken(tokens);
          tokens.add(confirmToken);
          const next = { ...application, confirmToken };
          backfilled.push(next);
          return next;
        });
        setApplications(withTokens);
        for (const row of backfilled) {
          void repo.saveApplication(row).catch((err: unknown) => {
            reportSyncIssue(
              "applications",
              err instanceof Error ? err.message : "Could not save the magic link.",
            );
          });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        reportSyncIssue(
          "applications",
          err instanceof Error ? err.message : "Could not load the applications.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  /*
   * Minting is synchronous and sometimes happens several times in one tick: a
   * quick-add writes the creator and their invitation together, and a batch
   * invitation loops over the selection. State does not update between those
   * calls, so the tokens and promo codes already handed out are tracked in
   * refs as well, and every mint consults them before it picks a value.
   */
  const mintedTokens = useRef<Set<string>>(new Set());
  const mintedPromoCodes = useRef<Set<string>>(new Set());

  const takenTokens = useCallback((): Set<string> => {
    const taken = new Set(mintedTokens.current);
    for (const application of applications) {
      if (application.confirmToken) taken.add(application.confirmToken);
    }
    return taken;
  }, [applications]);

  const takenPromoCodes = useCallback((): Set<string> => {
    const taken = new Set(mintedPromoCodes.current);
    for (const application of applications) {
      if (application.promoCode) taken.add(application.promoCode);
    }
    return taken;
  }, [applications]);

  const rememberMinted = useCallback((application: Application) => {
    if (application.confirmToken) mintedTokens.current.add(application.confirmToken);
    if (application.promoCode) mintedPromoCodes.current.add(application.promoCode);
  }, []);

  const addApplication = useCallback(
    (input: NewApplicationInput): AddApplicationResult => {
      const now = new Date().toISOString();
      const campaign = getCampaignById(input.campaignId);
      if (!campaign) return { created: false, reason: "campaign-closed" };

      // The deadline is enforced here as well as in the UI so a stale public
      // page (or a direct call) cannot slip an application in after the cut-off.
      const deadline = campaign.applicationDeadline || campaign.endDate;
      if (isPastDeadline(deadline)) {
        return { created: false, reason: "campaign-closed" };
      }

      // Cap on incoming applications — inbox flood control. A campaign with a
      // cap of 0 accepts nobody.
      const received = applications.filter((a) => a.campaignId === campaign.id).length;
      if (received >= campaign.maxApplications) {
        return { created: false, reason: "limit-reached" };
      }

      const handle = normaliseHandle(input.handle);
      const existing = findByHandle(handle);

      // Blacklisted KOLs are refused before any record is written, so a fresh
      // application never lands in the marketer's inbox.
      if (existing && existing.status === "blacklist") {
        return { created: false, reason: "blacklisted" };
      }

      let kolId: number;
      if (existing) {
        // Known KOL — reuse the CRM record and refresh what changed.
        kolId = existing.id;
        touchLastContacted(kolId);

        const patch: Partial<Kol> = {};
        if (input.followers > 0) patch.followers = input.followers;
        if (!existing.whatsapp && input.whatsapp.trim()) {
          patch.whatsapp = input.whatsapp.trim();
        }
        if (!existing.email && input.email.trim()) {
          patch.email = input.email.trim();
        }
        if (!existing.platforms.includes(input.platform)) {
          patch.platforms = [...existing.platforms, input.platform];
        }
        if (Object.keys(patch).length > 0) updateKol(kolId, patch);
      } else {
        // New face — create the CRM record on the fly.
        const created = addKol({
          name: input.name,
          handle,
          platform: input.platform,
          platforms: [input.platform],
          primaryPlatform: input.platform,
          followers: input.followers,
          whatsapp: input.whatsapp,
          email: input.email,
          source: "inbound",
          status: "active",
        });
        kolId = created.id;
      }

      const next: Application = {
        id: generateId(),
        campaignId: input.campaignId,
        kolId,
        status: "New",
        appliedAt: now,
        updatedAt: now,
        pickupStoreId: input.pickupStoreId,
        variantId: input.variantId,
        notes: input.notes,
        customAnswers: input.customAnswers,
        confirmToken: makeConfirmToken(takenTokens()),
      };
      rememberMinted(next);
      setApplications((prev) => [next, ...prev]);
      push("applications", next);
      if (repo) {
        void repo.saveApplication(next).catch((err: unknown) => {
          reportSyncIssue(
            "applications",
              err instanceof Error ? err.message : "Could not save the application.",
          );
        });
      }
      return { created: true, application: next };
    },
    [
      addKol,
      applications,
      findByHandle,
      getCampaignById,
      push,
      rememberMinted,
      repo,
      takenTokens,
      touchLastContacted,
      updateKol,
    ],
  );

  const updateStatus = useCallback(
    (id: string, status: ApplicationStatus, extras?: Partial<Application>) => {
      const now = new Date().toISOString();
      setApplications((prev) =>
        prev.map((a) => {
          if (a.id !== id) return a;
          const merged: Application = { ...a, ...extras, status, updatedAt: now };
          return { ...merged, ...statusTimestamp(merged, status, now) };
        }),
      );
      const current = applications.find((a) => a.id === id);
      if (current) {
        const merged: Application = { ...current, ...extras, status, updatedAt: now };
        const stamped: Application = { ...merged, ...statusTimestamp(merged, status, now) };
        push("applications", stamped);
        if (repo) {
          void repo.saveApplication(stamped).catch((err: unknown) => {
            reportSyncIssue(
              "applications",
              err instanceof Error ? err.message : "Could not save the application.",
            );
          });
        }
      }
    },
    [applications, push, repo],
  );
  /**
   * Records the settlement raised against an application. The settlement
   * ledger owns the money; this is only the back-reference so the
   * application can show its payout at a glance.
   */
  const linkSettlement = useCallback(
    (applicationId: string, settlementId: string) => {
      const now = new Date().toISOString();
      setApplications((prev) =>
        prev.map((a) =>
          a.id === applicationId ? { ...a, settlementId, updatedAt: now } : a,
        ),
      );
      const current = applications.find((a) => a.id === applicationId);
      if (current) {
        const merged: Application = { ...current, settlementId, updatedAt: now };
        push("applications", merged);
        if (repo) {
          void repo.saveApplication(merged).catch((err: unknown) => {
            reportSyncIssue(
              "applications",
              err instanceof Error ? err.message : "Could not save the application.",
            );
          });
        }
      }
    },
    [applications, push, repo],
  );

  const approveApplication = useCallback(
    (id: string, opts?: ApproveApplicationOptions) => {
      const now = new Date().toISOString();
      setApplications((prev) =>
        prev.map((a) => {
          if (a.id !== id) return a;
          return {
            ...a,
            ...opts,
            status: "Approved",
            approvedAt: a.approvedAt ?? now,
            updatedAt: now,
          };
        }),
      );
      const current = applications.find((a) => a.id === id);
      if (current) {
        const merged: Application = {
          ...current,
          ...opts,
          status: "Approved",
          approvedAt: current.approvedAt ?? now,
          updatedAt: now,
        };
        push("applications", merged);
        if (repo) {
          void repo.saveApplication(merged).catch((err: unknown) => {
            reportSyncIssue(
              "applications",
              err instanceof Error ? err.message : "Could not save the application.",
            );
          });
        }
      }
    },
    [applications, push, repo],
  );

  const rejectApplication = useCallback(
    (id: string, reason: string) => {
      const now = new Date().toISOString();
      setApplications((prev) =>
        prev.map((a) =>
          a.id === id
            ? {
                ...a,
                status: "Rejected",
                rejectReason: reason,
                rejectedAt: a.rejectedAt ?? now,
                updatedAt: now,
              }
            : a,
        ),
      );
      const current = applications.find((a) => a.id === id);
      if (current) {
        const merged: Application = {
          ...current,
          status: "Rejected",
          rejectReason: reason,
          rejectedAt: current.rejectedAt ?? now,
          updatedAt: now,
        };
        push("applications", merged);
        if (repo) {
          void repo.saveApplication(merged).catch((err: unknown) => {
            reportSyncIssue(
              "applications",
              err instanceof Error ? err.message : "Could not save the application.",
            );
          });
        }
      }
    },
    [applications, push, repo],
  );

  /**
   * Builds a unique promo code for a campaign + KOL pair and stores it (plus
   * the campaign-derived discount) on the matching application.
   * Collisions get a 2-char suffix: FX-AGS-042-X7
   */
  const generatePromoCode = useCallback(
    (campaignId: number, kolId: number): string => {
      const campaign = getCampaignById(campaignId);
      const kol = getKolById(kolId);
      if (!campaign || !kol) return "";

      const target = applications.find(
        (a) => a.campaignId === campaignId && a.kolId === kolId,
      );
      // Codes minted earlier in this tick are not in state yet, so the ref is
      // consulted too. The target's own code does not count as taken by itself.
      const used = takenPromoCodes();
      if (target?.promoCode) used.delete(target.promoCode);

      const base = buildPromoCode(campaign, kol);
      // A template with {kol} is meant to be unique per KOL, so a clash gets
      // a suffix. A shared template (no {kol}) is the same code for every KOL
      // in the campaign by design — suffixing it would break that.
      const perKol = isPerKolTemplate(campaign.promoCodeTemplate ?? "");
      let code = base;
      if (perKol && used.has(code)) {
        do {
          code = `${base}-${randomPromoSuffix()}`;
        } while (used.has(code));
      }
      // Recorded before the state update below, so a code minted later in this
      // same tick cannot repeat it.
      mintedPromoCodes.current.add(code);

      if (target) {
        const discount = promoValueForCampaign(campaign);
        const updatedAt = new Date().toISOString();
        setApplications((prev) =>
          prev.map((a) =>
            a.id === target.id
              ? {
                  ...a,
                  promoCode: code,
                  discountValue: discount,
                  updatedAt,
                }
              : a,
          ),
        );
        const merged: Application = {
          ...target,
          promoCode: code,
          discountValue: discount,
          updatedAt,
        };
        push("applications", merged);
        if (repo) {
          void repo.saveApplication(merged).catch((err: unknown) => {
            reportSyncIssue(
              "applications",
              err instanceof Error ? err.message : "Could not save the application.",
            );
          });
        }
      }

      return code;
    },
    [applications, getCampaignById, getKolById, push, repo, takenPromoCodes],
  );

  const logMessage = useCallback(
    (entry: Omit<MessageLogEntry, "id" | "sentAt">): MessageLogEntry => {
      const full: MessageLogEntry = {
        ...entry,
        id: generateLogId(),
        sentAt: new Date().toISOString(),
      };
      setMessageLog((prev) => [full, ...prev]);
      push("messageLog", full);
      return full;
    },
    [push],
  );

  const messagesFor = useCallback(
    (applicationId: string): MessageLogEntry[] =>
      messageLog.filter((m) => m.applicationId === applicationId),
    [messageLog],
  );

  const getByCampaign = useCallback(
    (campaignId: number) => applications.filter((a) => a.campaignId === campaignId),
    [applications],
  );

  const getById = useCallback(
    (id: string) => applications.find((a) => a.id === id),
    [applications],
  );

  const getByConfirmToken = useCallback(
    (token: string): Application | undefined => {
      const trimmed = token.trim();
      if (!trimmed) return undefined;
      return applications.find((application) => application.confirmToken === trimmed);
    },
    [applications],
  );

  const inviteKolToCampaign = useCallback(
    (input: InviteKolInput): Application => {
      // Already on this campaign? Hand the existing record back rather than
      // creating a second invitation for the same person.
      const existing = applications.find(
        (application) =>
          application.campaignId === input.campaignId &&
          application.kolId === input.kolId &&
          application.status !== "Rejected",
      );
      if (existing) return existing;

      const now = new Date().toISOString();
      const campaign = getCampaignById(input.campaignId);
      // A creator quick-added moments ago is not in the KOL context yet, so the
      // caller hands the record over instead of the lookup finding it.
      const kol = input.kol ?? getKolById(input.kolId);
      const tokens = takenTokens();

      /*
       * The promo code is built here rather than through generatePromoCode,
       * because that helper patches an application it expects to find in
       * state — and this one is not in state until the line below. Same rules:
       * a per-KOL template must not clash, a shared template stays shared.
       */
      let promoCode: string | undefined;
      let discountValue: string | undefined;
      if (campaign && kol && campaign.promoCodeTemplate.trim()) {
        const baseCode = buildPromoCode(campaign, kol);
        const used = takenPromoCodes();
        let code = baseCode;
        if (isPerKolTemplate(campaign.promoCodeTemplate) && used.has(code)) {
          do {
            code = baseCode + "-" + randomPromoSuffix();
          } while (used.has(code));
        }
        promoCode = code;
        discountValue = promoValueForCampaign(campaign);
      }

      const next: Application = {
        id: generateId(),
        campaignId: input.campaignId,
        kolId: input.kolId,
        status: "New",
        appliedAt: now,
        updatedAt: now,
        // A campaign names its pickup branches; the first is the sensible
        // default. The store list is the source of truth for real ids.
        pickupStoreId: campaign?.storeIds[0] ?? stores[0]?.id ?? "cwb",
        variantId: input.variantId ?? campaign?.variants[0]?.id,
        outreachTier: input.outreachTier,
        confirmToken: makeConfirmToken(tokens),
        promoCode,
        discountValue,
      };
      // Recorded before the state update: the next invitation in this same tick
      // reads the ref, not the state it cannot see yet.
      rememberMinted(next);

      setApplications((prev) => [next, ...prev]);
      push("applications", next);
      if (repo) {
        void repo.saveApplication(next).catch((err: unknown) => {
          reportSyncIssue(
            "applications",
            err instanceof Error ? err.message : "Could not save the invitation.",
          );
        });
      }
      return next;
    },
    [
      applications,
      getCampaignById,
      getKolById,
      push,
      rememberMinted,
      repo,
      takenPromoCodes,
      takenTokens,
    ],
  );

  const submitMagicConfirmation = useCallback(
    (token: string, input: MagicConfirmInput) => {
      const target = applications.find((application) => application.confirmToken === token);
      if (!target) {
        return { ok: false, error: "This confirmation link is not valid." };
      }

      const courier = input.fulfillmentMethod === "courier";
      if (courier) {
        const recipient = (input.shippingRecipient ?? "").trim();
        const phone = (input.shippingPhone ?? "").trim();
        const address = (input.shippingAddress ?? "").trim();
        if (!recipient || !phone || !address) {
          return {
            ok: false,
            error: "Please fill in the recipient, contact number and delivery address.",
          };
        }
      } else if (!(input.pickupStoreId ?? "").trim()) {
        return { ok: false, error: "Please choose a store to collect from." };
      }

      const now = new Date().toISOString();
      // Only an early-stage application moves forward. A KOL confirming a
      // link after the product already shipped must not drag it backwards.
      const advance = target.status === "New" || target.status === "Reviewing";

      const changes: Partial<Application> = {
        fulfillmentMethod: input.fulfillmentMethod,
        variantId: input.variantId ?? target.variantId,
        shippingRecipient: courier ? (input.shippingRecipient ?? "").trim() : target.shippingRecipient,
        shippingPhone: courier ? (input.shippingPhone ?? "").trim() : target.shippingPhone,
        shippingAddress: courier ? (input.shippingAddress ?? "").trim() : target.shippingAddress,
        pickupStoreId: courier ? target.pickupStoreId : input.pickupStoreId,
        pickupPreferredDate: courier ? target.pickupPreferredDate : input.pickupPreferredDate,
        confirmedAt: now,
        termsAcceptedAt: now,
        updatedAt: now,
      };
      if (advance) {
        changes.status = "Approved";
        changes.approvedAt = target.approvedAt ?? now;
      }

      const updated: Application = { ...target, ...changes };
      // Merge into whatever is in state now, so a concurrent edit to another
      // field on the same record survives.
      setApplications((prev) =>
        prev.map((application) =>
          application.id === target.id ? { ...application, ...changes } : application,
        ),
      );
      push("applications", updated);
      if (repo) {
        void repo.saveApplication(updated).catch((err: unknown) => {
          reportSyncIssue(
            "applications",
            err instanceof Error ? err.message : "Could not save the confirmation.",
          );
        });
      }

      // Prefill next time: the CRM record keeps the address the KOL just gave.
      const kol = getKolById(target.kolId);
      if (kol) {
        const patch: Partial<Kol> = {};
        if (updated.shippingAddress && updated.shippingAddress !== kol.shippingAddress) {
          patch.shippingAddress = updated.shippingAddress;
        }
        if (updated.shippingPhone && !kol.whatsapp) {
          patch.whatsapp = updated.shippingPhone;
        }
        if (Object.keys(patch).length > 0) updateKol(kol.id, patch);
      }

      return { ok: true, application: updated };
    },
    [applications, getKolById, push, repo, updateKol],
  );

  const newCount = useMemo(
    () => applications.filter((a) => a.status === "New").length,
    [applications],
  );

  const value = useMemo(
    () => ({
      applications,
      newCount,
      messageLog,
      addApplication,
      updateStatus,
      approveApplication,
      rejectApplication,
      generatePromoCode,
      logMessage,
      messagesFor,
      getByCampaign,
      getById,
      linkSettlement,
      getByConfirmToken,
      inviteKolToCampaign,
      submitMagicConfirmation,
    }),
    [
      applications,
      newCount,
      messageLog,
      addApplication,
      updateStatus,
      approveApplication,
      rejectApplication,
      generatePromoCode,
      logMessage,
      messagesFor,
      getByCampaign,
      getById,
      linkSettlement,
      getByConfirmToken,
      inviteKolToCampaign,
      submitMagicConfirmation,
    ],
  );

  return (
    <ApplicationsContext.Provider value={value}>{children}</ApplicationsContext.Provider>
  );
};

export const useApplications = (): ApplicationsContextValue => {
  const ctx = useContext(ApplicationsContext);
  if (!ctx) {
    throw new Error("useApplications must be used within an ApplicationsProvider");
  }
  return ctx;
};
