import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { WAREHOUSES, isLowStock, stockIn, totalStock, warehouseName } from "@/utils/commerceRules";
import {
  DEFAULT_SENDER_NAME,
  buildOverdueReminderMessage,
  daysOverdue,
  todayIso,
  whatsappReminderLink,
} from "@/utils/cashflow";
import { formatHkd } from "@/utils/format";
import type {
  CommerceOrder,
  CommerceProduct,
  CrmEntity,
  SettlementRecord,
  UltimatePaDraft,
  UltimatePaDraftStatus,
  UltimatePaDraftType,
  UltimatePaFindings,
  UltimatePaQuotationPayload,
  UltimatePaOverduePayload,
  UltimatePaReorderPayload,
  UltimatePaBriefPayload,
} from "@/types";

/**
 * The browser's only door to the Ultimate PA.
 *
 * Two paths, one contract. With a Supabase project configured the request goes
 * to the `ultimate-pa` Edge Function, which holds the Gemini key and reads the
 * workspace snapshot with the server-side key. Without one — or when that
 * function cannot be reached — the same four draft types are produced locally
 * from the state already in the browser.
 *
 * Either way this module only ever produces a *draft*. It writes no order, no
 * stock and no settlement: approving a draft is what turns it into one, and
 * that action runs through the normal contexts with the normal permissions.
 */

const LOCAL_DRAFTS_KEY = "legionone_ai_drafts_v1";
const HISTORY_LIMIT = 8;

/** Quantity assumed when a request names no number of units. */
const DEFAULT_QUANTITY = 10;

/**
 * The state the assistant is allowed to reason over, supplied by the caller.
 *
 * Passed in rather than read from contexts here so this module stays free of
 * React and can be exercised on its own.
 */
export interface UltimatePaSnapshot {
  entities: CrmEntity[];
  products: CommerceProduct[];
  orders: CommerceOrder[];
  settlements: SettlementRecord[];
}

export interface UltimatePaAskInput {
  prompt: string;
  sourceChannel?: string;
  workspaceId: string | null;
  snapshot: UltimatePaSnapshot;
  /** The workspace name, used to sign reminder drafts. */
  workspaceName?: string;
}

export interface UltimatePaAskResult {
  draft: UltimatePaDraft;
  /** True when no model was consulted and the local parser wrote the draft. */
  dryRun: boolean;
}

type DraftMeta = Pick<
  UltimatePaDraft,
  "id" | "rawInput" | "sourceChannel" | "status" | "createdAt"
>;

// ---------------------------------------------------------------------------
// Defensive readers for values that crossed a network boundary
// ---------------------------------------------------------------------------

const asString = (value: unknown): string => (typeof value === "string" ? value : "");

const asNumber = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(asString).filter((item) => item.length > 0) : [];

const asRows = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.map(asRecord).filter((row): row is Record<string, unknown> => row !== null)
    : [];

const DRAFT_TYPES: UltimatePaDraftType[] = [
  "quotation_draft",
  "overdue_reminder",
  "reorder_po",
  "boss_brief",
];

const isDraftType = (value: unknown): value is UltimatePaDraftType =>
  typeof value === "string" && DRAFT_TYPES.some((candidate) => candidate === value);

interface QuantityLine {
  sku: string;
  quantity: number;
}

interface ReorderLine extends QuantityLine {
  unitCostHkd: number;
}

const readQuantityLines = (value: unknown): QuantityLine[] => {
  if (!Array.isArray(value)) return [];
  const lines: QuantityLine[] = [];
  for (const entry of value) {
    const row = asRecord(entry);
    if (!row) continue;
    const sku = asString(row.sku).trim();
    const quantity = Math.max(0, Math.floor(asNumber(row.quantity)));
    if (!sku || quantity <= 0) continue;
    lines.push({ sku, quantity });
  }
  return lines;
};

const readReorderLines = (value: unknown): ReorderLine[] => {
  if (!Array.isArray(value)) return [];
  const lines: ReorderLine[] = [];
  for (const entry of value) {
    const row = asRecord(entry);
    if (!row) continue;
    const sku = asString(row.sku).trim();
    const quantity = Math.max(0, Math.floor(asNumber(row.quantity)));
    if (!sku || quantity <= 0) continue;
    lines.push({ sku, quantity, unitCostHkd: Math.max(0, asNumber(row.unitCostHkd)) });
  }
  return lines;
};

const readFindings = (value: unknown): UltimatePaFindings => {
  const record = asRecord(value);
  return {
    crm: asStringList(record?.crm),
    commerce: asStringList(record?.commerce),
    finance: asStringList(record?.finance),
  };
};

/**
 * Rebuilds a draft the Edge Function returned.
 *
 * The payload is rebuilt field by field per type instead of copied wholesale,
 * so a model that drifts off the contract produces a rejected draft rather
 * than a half-shaped one the approval handler then has to trust.
 */
const normalizeDraft = (raw: unknown, meta: DraftMeta): UltimatePaDraft | null => {
  const record = asRecord(raw);
  if (!record || !isDraftType(record.type)) return null;

  const payload = asRecord(record.payload);
  if (!payload) return null;

  const base = {
    ...meta,
    title: asString(record.title) || "Untitled draft",
    summary: asString(record.summary),
    findings: readFindings(record.findings),
  };

  if (record.type === "quotation_draft") {
    const lines = readQuantityLines(payload.lines);
    return {
      ...base,
      type: "quotation_draft",
      payload: {
        clientEntityId: asString(payload.clientEntityId),
        clientName: asString(payload.clientName),
        warehouseId: asString(payload.warehouseId),
        lines,
        notes: asString(payload.notes),
      },
    };
  }

  if (record.type === "overdue_reminder") {
    return {
      ...base,
      type: "overdue_reminder",
      payload: {
        settlementId: asString(payload.settlementId),
        entityName: asString(payload.entityName),
        message: asString(payload.message),
        whatsapp: asString(payload.whatsapp),
      },
    };
  }

  if (record.type === "reorder_po") {
    const lines = readReorderLines(payload.lines);
    return {
      ...base,
      type: "reorder_po",
      payload: {
        description: asString(payload.description),
        supplierEntityId: asString(payload.supplierEntityId),
        lines,
      },
    };
  }

  return {
    ...base,
    type: "boss_brief",
    payload: { text: asString(payload.text) },
  };
};

// ---------------------------------------------------------------------------
// The local deterministic parser
//
// Mirrors the Edge Function's fallback so the drawer behaves identically
// without a Supabase project, a Gemini key, or a network.
// ---------------------------------------------------------------------------

const OVERDUE_WORDS = ["overdue", "remind", "chase", "逾期", "催"];
const REORDER_WORDS = ["reorder", "restock", "low stock", "low-stock", "補貨", "缺貨"];
const QUOTE_WORDS = ["quote", "quotation", "order", "units", "報價", "訂"];

const detectIntent = (prompt: string): UltimatePaDraftType => {
  const text = prompt.toLowerCase();
  if (OVERDUE_WORDS.some((word) => text.includes(word))) return "overdue_reminder";
  if (REORDER_WORDS.some((word) => text.includes(word))) return "reorder_po";
  if (QUOTE_WORDS.some((word) => text.includes(word))) return "quotation_draft";
  return "boss_brief";
};

/** The SKU the request names, else the first sellable one. */
const findProduct = (prompt: string, products: CommerceProduct[]): CommerceProduct | null => {
  const upper = prompt.toUpperCase();
  const named = products.find((product) => upper.includes(product.sku.toUpperCase()));
  if (named) return named;
  return products.find((product) => product.status === "active") ?? null;
};

/**
 * The number of units the request asks for.
 *
 * Anchored to a unit word on purpose: "SKU-B205" already contains digits, so
 * a loose number match would read the SKU code as a quantity.
 */
const findQuantity = (prompt: string): number => {
  const match = prompt.match(/(\d{1,6})\s*(units?|pcs?|pieces?|qty|個|件)/i);
  if (!match) return DEFAULT_QUANTITY;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_QUANTITY;
};

/** A warehouse that can actually cover the order, preferring the named one. */
const pickWarehouse = (product: CommerceProduct | null, quantity: number, prompt: string): string => {
  const named = WAREHOUSES.find((warehouse) =>
    prompt.toLowerCase().includes(warehouse.name.toLowerCase()),
  );
  if (named) return named.id;
  if (product) {
    const stocked = WAREHOUSES.find(
      (warehouse) => stockIn(product, warehouse.id) >= quantity,
    );
    if (stocked) return stocked.id;
  }
  return WAREHOUSES[0].id;
};

const clientsIn = (entities: CrmEntity[]): CrmEntity[] =>
  entities.filter((entity) => entity.type === "client" && entity.status === "active");

const suppliersIn = (entities: CrmEntity[]): CrmEntity[] =>
  entities.filter((entity) => entity.type === "supplier" && entity.status === "active");

/** The client whose name appears in the request, if any. */
const findClient = (prompt: string, entities: CrmEntity[]): CrmEntity | null => {
  const lower = prompt.toLowerCase();
  return clientsIn(entities).find((entity) => lower.includes(entity.name.toLowerCase())) ?? null;
};

const buildQuotationDraft = (
  snapshot: UltimatePaSnapshot,
  prompt: string,
  meta: DraftMeta,
): UltimatePaDraft => {
  const product = findProduct(prompt, snapshot.products);
  const quantity = findQuantity(prompt);
  const matchedClient = findClient(prompt, snapshot.entities);
  const fallbackClient = clientsIn(snapshot.entities)[0] ?? null;
  const client = matchedClient ?? fallbackClient;
  const warehouseId = pickWarehouse(product, quantity, prompt);

  const unitPrice = product ? product.unitPriceHkd : 0;
  const unitCost = product ? product.unitCostHkd : 0;
  const total = unitPrice * quantity;
  const margin = total > 0 ? Math.round(((total - unitCost * quantity) / total) * 1000) / 10 : 0;
  const available = product ? stockIn(product, warehouseId) : 0;

  const findings: UltimatePaFindings = {
    crm: [
      matchedClient
        ? "Client matched in the CRM: " + matchedClient.name + " (" + matchedClient.id + ")"
        : client
          ? "No CRM client was named in the request — defaulted to " +
            client.name +
            " (" +
            client.id +
            ")."
          : "No active client in the CRM depot to invoice.",
    ],
    commerce: product
      ? [
          product.sku + " — " + product.name,
          String(available) + " of " + String(quantity) + " unit(s) available at " +
            warehouseName(warehouseId),
        ]
      : ["No active SKU in the catalogue to quote."],
    finance: [
      "Quotation value " + formatHkd(total) + " at the listed price",
      "Gross margin " + String(margin) + "%",
    ],
  };

  if (available < quantity) {
    findings.commerce.push("Short by " + String(quantity - available) + " unit(s) — restock first.");
  }

  const payload: UltimatePaQuotationPayload = {
    clientEntityId: client ? client.id : "",
    clientName: client ? client.name : "",
    warehouseId,
    lines: product ? [{ sku: product.sku, quantity }] : [],
    notes: prompt,
  };

  return {
    ...meta,
    type: "quotation_draft",
    title: product ? "Quotation — " + product.sku : "Quotation draft",
    summary: product
      ? String(quantity) + " × " + product.sku + " for " + (client ? client.name : "no client") +
        " from " + warehouseName(warehouseId) + " (" + formatHkd(total) + ", " +
        String(margin) + "% margin)."
      : "No SKU in the catalogue matched this request.",
    findings,
    payload,
  };
};

/** The largest unpaid client invoice that is past its due date. */
const findLargestOverdue = (settlements: SettlementRecord[]): SettlementRecord | null => {
  const today = todayIso();
  const overdue = settlements.filter(
    (record) =>
      record.category === "client_invoice" &&
      record.direction === "in" &&
      record.status !== "paid" &&
      record.status !== "draft" &&
      daysOverdue(record, today) > 0,
  );
  if (overdue.length === 0) return null;
  return overdue.reduce((largest, record) =>
    record.amountHkd > largest.amountHkd ? record : largest,
  );
};

const buildOverdueDraft = (
  snapshot: UltimatePaSnapshot,
  workspaceName: string,
  meta: DraftMeta,
): UltimatePaDraft => {
  const record = findLargestOverdue(snapshot.settlements);

  if (!record) {
    // The question usually asks two things; answer the stock half even when
    // there is no invoice to chase.
    const low = snapshot.products.filter(isLowStock);
    const openOrders = snapshot.orders.filter((order) => order.status !== "invoiced");
    const findings: UltimatePaFindings = {
      crm: [String(clientsIn(snapshot.entities).length) + " active client(s) on file"],
      commerce: [
        openOrders.length === 0
          ? "No open order in the book."
          : String(openOrders.length) + " open order(s) still to fulfil.",
        low.length === 0
          ? "Every active SKU is above its reorder threshold."
          : "Below threshold: " +
            low.map((product) => product.sku + " (" + String(totalStock(product)) + ")").join(", "),
      ],
      finance: ["No unpaid client invoice is past its due date."],
    };
    const payload: UltimatePaOverduePayload = {
      settlementId: "",
      entityName: "",
      message: "",
      whatsapp: "",
    };
    return {
      ...meta,
      type: "overdue_reminder",
      title: "No overdue invoice",
      summary: "Nothing is past its due date in the ledger right now — there is no one to chase.",
      findings,
      payload,
    };
  }

  const late = daysOverdue(record);
  const client = snapshot.entities.find((entity) => entity.id === record.entityId) ?? null;
  const message = buildOverdueReminderMessage(record, todayIso(), workspaceName);
  const link = whatsappReminderLink(record, client?.whatsapp, todayIso(), workspaceName);

  // The cross-pillar half of the question: if this client still has an open
  // order, can the warehouse actually fill it once they pay?
  const openOrder = snapshot.orders.find(
    (order) => order.clientEntityId === record.entityId && order.status !== "invoiced",
  );
  const commerceFindings: string[] = [];
  if (openOrder) {
    const coverable = openOrder.lineItems.every((item) => {
      const product = snapshot.products.find((candidate) => candidate.sku === item.sku);
      return product ? stockIn(product, openOrder.warehouseId) >= item.quantity : false;
    });
    commerceFindings.push(
      "Open order " +
        openOrder.id +
        " (" +
        openOrder.status +
        ") — stock " +
        (coverable ? "covers" : "does NOT cover") +
        " the full line at " +
        warehouseName(openOrder.warehouseId),
    );
  } else {
    commerceFindings.push("No open order against this client in the order book.");
  }
  const lowStock = snapshot.products.filter(isLowStock);
  commerceFindings.push(
    lowStock.length === 0
      ? "No SKU below its reorder threshold."
      : String(lowStock.length) +
        " SKU(s) below threshold: " +
        lowStock.map((product) => product.sku).join(", "),
  );

  const findings: UltimatePaFindings = {
    crm: [
      record.entityName + " (" + record.entityId + ")",
      client?.contactPerson
        ? "Contact: " + client.contactPerson
        : "No contact person recorded for this client.",
    ],
    commerce: commerceFindings,
    finance: [
      "Largest overdue invoice " + record.id,
      formatHkd(record.amountHkd) + " — " + String(late) + " day(s) past " + (record.dueDate ?? "—"),
    ],
  };

  const payload: UltimatePaOverduePayload = {
    settlementId: record.id,
    entityName: record.entityName,
    message,
    whatsapp: link ?? "",
  };

  return {
    ...meta,
    type: "overdue_reminder",
    title: "Chase " + record.entityName,
    summary:
      formatHkd(record.amountHkd) +
      " is " +
      String(late) +
      " day(s) overdue on invoice " +
      record.id +
      ". A reminder is drafted and ready to send.",
    findings,
    payload,
  };
};

const buildReorderDraft = (
  snapshot: UltimatePaSnapshot,
  meta: DraftMeta,
): UltimatePaDraft => {
  const low = snapshot.products.filter(isLowStock);
  const supplier = suppliersIn(snapshot.entities)[0] ?? null;

  // Buy back to twice the threshold: enough to stop reordering every week
  // without tying up cash in a full container.
  const lines: ReorderLine[] = low.map((product) => ({
    sku: product.sku,
    quantity: Math.max(1, product.reorderThreshold * 2 - totalStock(product)),
    unitCostHkd: product.unitCostHkd,
  }));

  const value = lines.reduce((sum, line) => sum + line.quantity * line.unitCostHkd, 0);

  const findings: UltimatePaFindings = {
    crm: [
      supplier
        ? "Supplier: " + supplier.name + " (" + supplier.id + ")"
        : "No active supplier in the CRM depot to bill.",
    ],
    commerce: low.map(
      (product) =>
        product.sku + ": " + String(totalStock(product)) + " on hand, threshold " +
        String(product.reorderThreshold),
    ),
    finance: [
      "Purchase order value " + formatHkd(value),
      "Recorded as a supplier bill for approval, not paid here.",
    ],
  };

  const payload: UltimatePaReorderPayload = {
    description: low.length > 0 ? "Restock " + low.map((p) => p.sku).join(", ") : "Restock order",
    supplierEntityId: supplier ? supplier.id : "",
    lines,
  };

  return {
    ...meta,
    type: "reorder_po",
    title: low.length > 0 ? "Restock " + String(low.length) + " SKU(s)" : "No restock needed",
    summary:
      low.length > 0
        ? low.map((p) => p.sku).join(", ") +
          " are at or below their reorder threshold. A supplier bill of " +
          formatHkd(value) +
          " is drafted."
        : "Every active SKU is above its reorder threshold — nothing to buy.",
    findings,
    payload,
  };
};

const buildBossBriefDraft = (
  snapshot: UltimatePaSnapshot,
  meta: DraftMeta,
): UltimatePaDraft => {
  const today = todayIso();
  const open = snapshot.settlements.filter((record) => record.status !== "paid");
  const moneyIn = open
    .filter((record) => record.direction === "in")
    .reduce((sum, record) => sum + record.amountHkd, 0);
  const moneyOut = open
    .filter((record) => record.direction === "out")
    .reduce((sum, record) => sum + record.amountHkd, 0);
  const overdue = open.filter((record) => daysOverdue(record, today) > 0);
  const overdueValue = overdue.reduce((sum, record) => sum + record.amountHkd, 0);
  const low = snapshot.products.filter(isLowStock);
  const pendingPayouts = open.filter(
    (record) => record.category === "kol_payout" || record.category === "staff_payout",
  );
  const quoted = snapshot.orders.filter((order) => order.status === "draft" || order.status === "sent");

  const text = [
    "Position as of " + today + ".",
    "",
    "Cashflow: " + formatHkd(moneyIn) + " still to come in, " + formatHkd(moneyOut) + " still to go out.",
    "Overdue: " + String(overdue.length) + " invoice(s) worth " + formatHkd(overdueValue) + ".",
    "Stock: " +
      (low.length > 0
        ? low.map((product) => product.sku + " (" + String(totalStock(product)) + ")").join(", ")
        : "every active SKU is above its threshold") +
      ".",
    "Pipeline: " + String(quoted.length) + " quotation(s) not yet confirmed.",
    "Payouts: " + String(pendingPayouts.length) + " pending, worth " +
      formatHkd(pendingPayouts.reduce((sum, record) => sum + record.amountHkd, 0)) + ".",
  ].join("\n");

  const findings: UltimatePaFindings = {
    crm: [String(snapshot.entities.length) + " entity record(s) in scope"],
    commerce:
      low.length > 0
        ? low.map((product) => product.sku + ": " + String(totalStock(product)) + " on hand")
        : ["No active SKU below its threshold."],
    finance: [
      "Money in " + formatHkd(moneyIn) + " / money out " + formatHkd(moneyOut),
      "Overdue " + formatHkd(overdueValue) + " across " + String(overdue.length) + " invoice(s)",
      "Pending payouts: " + String(pendingPayouts.length),
    ],
  };

  const payload: UltimatePaBriefPayload = { text };

  return {
    ...meta,
    type: "boss_brief",
    title: "End-of-day brief",
    summary:
      String(overdue.length) +
      " overdue invoice(s) worth " +
      formatHkd(overdueValue) +
      ", " +
      String(low.length) +
      " low-stock SKU(s), " +
      String(pendingPayouts.length) +
      " pending payout(s).",
    findings,
    payload,
  };
};

const buildLocalDraft = (
  snapshot: UltimatePaSnapshot,
  prompt: string,
  workspaceName: string,
  meta: DraftMeta,
): UltimatePaDraft => {
  const intent = detectIntent(prompt);
  if (intent === "overdue_reminder") return buildOverdueDraft(snapshot, workspaceName, meta);
  if (intent === "reorder_po") return buildReorderDraft(snapshot, meta);
  if (intent === "quotation_draft") return buildQuotationDraft(snapshot, prompt, meta);
  return buildBossBriefDraft(snapshot, meta);
};

// ---------------------------------------------------------------------------
// The local draft mirror
//
// Drafts made in this browser are kept so the history list survives a reload
// and so a decision can be shown immediately. In multi-tenant mode the
// authoritative row is in ai_drafts_audit; this is only a cache of it.
// ---------------------------------------------------------------------------

const isLocalDraft = (draft: unknown): draft is UltimatePaDraft => {
  const record = asRecord(draft);
  if (!record || !isDraftType(record.type)) return false;
  return typeof record.id === "string" && asRecord(record.payload) !== null;
};

export const loadLocalDrafts = (): UltimatePaDraft[] => {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_DRAFTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isLocalDraft);
  } catch {
    return [];
  }
};

const writeLocalDrafts = (drafts: UltimatePaDraft[]): void => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_DRAFTS_KEY, JSON.stringify(drafts.slice(0, HISTORY_LIMIT)));
  } catch {
    /* storage full or blocked — the drawer still works for this session */
  }
};

const rememberDraft = (draft: UltimatePaDraft): void => {
  const others = loadLocalDrafts().filter((candidate) => candidate.id !== draft.id);
  writeLocalDrafts([draft, ...others]);
};

const newLocalDraftId = (): string =>
  "LOCAL-" + Date.now().toString(36).toUpperCase() + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Asks the assistant for a draft.
 *
 * A refuted role (401/403) is surfaced as an error rather than quietly
 * downgraded to a local draft: a read-only accountant must not be given the
 * impression that a draft was produced on their behalf. Anything else — no
 * project, no key, a network failure — falls back to the local parser.
 */
export const askUltimatePa = async (input: UltimatePaAskInput): Promise<UltimatePaAskResult> => {
  const prompt = input.prompt.trim();
  if (!prompt) throw new Error("Type or paste a request before asking Ultimate PA.");

  const sourceChannel = input.sourceChannel?.trim() || "drawer";
  const workspaceName = input.workspaceName?.trim() || DEFAULT_SENDER_NAME;
  const meta: DraftMeta = {
    id: newLocalDraftId(),
    rawInput: prompt,
    sourceChannel,
    status: "pending",
    createdAt: new Date().toISOString(),
  };

  if (isSupabaseConfigured && supabase && input.workspaceId) {
    try {
      const result = await supabase.functions.invoke("ultimate-pa", {
        method: "POST",
        body: { workspaceId: input.workspaceId, prompt, sourceChannel },
      });

      if (result.error) {
        const status = (result.error as { context?: Response }).context?.status;
        if (status === 401 || status === 403) {
          throw new Error(
            status === 403
              ? "Your role in this workspace cannot use Ultimate PA."
              : "Your session expired — sign in again to use Ultimate PA.",
          );
        }
      } else {
        const body = asRecord(result.data);
        const draftId = asString(body?.draftId);
        const draft = normalizeDraft(body?.draft, {
          ...meta,
          id: draftId || meta.id,
        });
        if (draft) {
          rememberDraft(draft);
          return { draft, dryRun: body?.dryRun === true };
        }
      }
    } catch (error) {
      // A refuted role is a real answer and must not be masked by a fallback.
      if (error instanceof Error && error.message.includes("Ultimate PA")) throw error;
      if (error instanceof Error && error.message.includes("session expired")) throw error;
    }
  }

  const draft = buildLocalDraft(input.snapshot, prompt, workspaceName, meta);
  rememberDraft(draft);
  return { draft, dryRun: true };
};

/**
 * Records the boss's decision on a draft.
 *
 * Only the audit row moves. Executing the draft's suggestion is a separate,
 * explicit step in the drawer, so a rejected draft can never have touched the
 * order book, the stock or the ledger.
 */
export const resolveAiDraft = async (
  draftId: string,
  status: Exclude<UltimatePaDraftStatus, "pending">,
  userId?: string,
): Promise<void> => {
  const decidedAt = new Date().toISOString();

  const mirrored = loadLocalDrafts();
  if (mirrored.some((draft) => draft.id === draftId)) {
    writeLocalDrafts(
      mirrored.map((draft) => (draft.id === draftId ? { ...draft, status } : draft)),
    );
  }

  if (!isSupabaseConfigured || !supabase) return;
  // A draft produced offline has no server row to update.
  if (!/^[0-9a-f-]{36}$/i.test(draftId)) return;

  const { error } = await supabase
    .from("ai_drafts_audit")
    .update({
      status,
      approved_by: status === "approved" ? (userId ?? null) : null,
      approved_at: status === "approved" ? decidedAt : null,
    })
    .eq("id", draftId);

  if (error) {
    throw new Error(error.message || "Could not record the decision on this draft.");
  }
};

/**
 * The audit history to show under the composer.
 *
 * The workspace rows are the record; the local mirror is merged in so a draft
 * produced while offline still appears. Rows are dropped rather than thrown on,
 * because a history list must never break the drawer.
 */
export const loadDraftHistory = async (workspaceId: string | null): Promise<UltimatePaDraft[]> => {
  const local = loadLocalDrafts();

  if (!isSupabaseConfigured || !supabase || !workspaceId) return local.slice(0, HISTORY_LIMIT);

  try {
    const { data, error } = await supabase
      .from("ai_drafts_audit")
      .select("id, source_channel, raw_input, draft_payload, status, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(HISTORY_LIMIT);

    if (error) return local.slice(0, HISTORY_LIMIT);

    const rows = asRows(data);
    const remote: UltimatePaDraft[] = [];
    for (const row of rows) {
      const draft = normalizeDraft(row.draft_payload, {
        id: asString(row.id),
        rawInput: asString(row.raw_input),
        sourceChannel: asString(row.source_channel) || "drawer",
        status:
          row.status === "approved" || row.status === "rejected" ? row.status : "pending",
        createdAt: asString(row.created_at) || new Date().toISOString(),
      });
      if (draft) remote.push(draft);
    }

    const byId = new Map<string, UltimatePaDraft>();
    for (const draft of [...local, ...remote]) byId.set(draft.id, draft);
    return [...byId.values()]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, HISTORY_LIMIT);
  } catch {
    return local.slice(0, HISTORY_LIMIT);
  }
};
