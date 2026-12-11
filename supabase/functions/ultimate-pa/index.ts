/**
 * Ultimate PA - the workspace assistant behind the drawer (Supabase Edge
 * Function).
 *
 * The operator types a request ("chase the overdue invoices", "quote 20 units
 * of SKU-1 for Acme"). This function reads a small, read-only snapshot of the
 * workspace with the server-side key, asks Gemini for a draft, validates the
 * answer against the draft contract in src/, and falls back to a
 * deterministic parser when the model is unavailable or answers something the
 * contract does not accept. Either way the draft is recorded in
 * ai_drafts_audit and returned to the caller for review.
 *
 * Nothing in the business tables is ever written here. A draft only becomes
 * real when the operator approves it in the dashboard, so the single write is
 * the audit row.
 *
 * Plain fetch plus Web Crypto only, so the function has no dependencies.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey",
  "Access-Control-Max-Age": "86400",
};

const GEMINI_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";

/** Roles that may ask the assistant for a draft; cpa_readonly may not. */
const WRITE_ROLES: readonly string[] = ["owner", "admin", "member"];

const DRAFT_TYPES: readonly DraftType[] = [
  "quotation_draft",
  "overdue_reminder",
  "reorder_po",
  "boss_brief",
];

/** How many rows of each source are put in front of the model. */
const SNAPSHOT_LIMIT = 15;

/** Where a quotation goes when nothing in the request names a warehouse. */
const DEFAULT_WAREHOUSE = "HK-KwaiChung";

/** Quantity used when the request carries no number at all. */
const DEFAULT_QUANTITY = 10;

/** A stalled model must not hold the drawer open forever. */
const GEMINI_TIMEOUT_MS = 12000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Words that pick the deterministic draft type, checked in this order. */
const OVERDUE_WORDS: readonly string[] = ["overdue", "remind", "chase", "逾期", "催"];
const REORDER_WORDS: readonly string[] = [
  "reorder",
  "restock",
  "low stock",
  "low-stock",
  "補貨",
  "缺貨",
];
const QUOTE_WORDS: readonly string[] = ["quote", "quotation", "order", "units", "報價", "訂"];

type DraftType = "quotation_draft" | "overdue_reminder" | "reorder_po" | "boss_brief";

interface RestConfig {
  url: string;
  key: string;
}

interface CrmRow {
  id: string;
  code: string;
  type: string;
  name: string;
  status: string;
}

interface ProductRow {
  sku: string;
  name: string;
  unitPriceHkd: number;
  unitCostHkd: number;
  stockByWarehouse: Record<string, number>;
  reorderThreshold: number;
  status: string;
}

interface SettlementRow {
  id: string;
  category: string;
  direction: string;
  entityName: string;
  amountHkd: number;
  dueDate: string | null;
  status: string;
}

interface Snapshot {
  crm: CrmRow[];
  products: ProductRow[];
  settlements: SettlementRow[];
}

interface Findings {
  crm: string[];
  commerce: string[];
  finance: string[];
}

/** The draft contract the dashboard's types are built on. */
interface Draft {
  type: DraftType;
  title: string;
  summary: string;
  findings: Findings;
  payload: Record<string, unknown>;
}

interface QuoteLine {
  sku: string;
  quantity: number;
}

interface ReorderLine {
  sku: string;
  quantity: number;
  unitCostHkd: number;
}

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

/** Reads the server side configuration; null when it is incomplete. */
function readConfig(): RestConfig | null {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ""), key };
}

function readBearerToken(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : "";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Numbers may arrive as JSON numbers or as numeric strings; both are accepted. */
function readNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function restHeaders(config: RestConfig): Record<string, string> {
  return {
    apikey: config.key,
    Authorization: "Bearer " + config.key,
    Accept: "application/json",
  };
}

/** Builds a REST path with an encoded query string. */
function restPath(table: string, params: Record<string, string>): string {
  const query = Object.entries(params)
    .map((entry) => entry[0] + "=" + encodeURIComponent(entry[1]))
    .join("&");
  return "/rest/v1/" + table + (query ? "?" + query : "");
}

/**
 * Reads a list from the REST API. A read that fails is not fatal: the
 * assistant still owes the operator a draft, so the source is treated as
 * empty and the reason is logged.
 */
async function safeList(
  config: RestConfig,
  table: string,
  params: Record<string, string>,
): Promise<Record<string, unknown>[]> {
  try {
    const response = await fetch(config.url + restPath(table, params), {
      headers: restHeaders(config),
    });
    if (!response.ok) {
      console.error("snapshot read failed for " + table + " with status " + response.status);
      return [];
    }
    const data: unknown = await response.json();
    if (!Array.isArray(data)) return [];
    const rows: Record<string, unknown>[] = [];
    for (const item of data) {
      const record = asRecord(item);
      if (record) rows.push(record);
    }
    return rows;
  } catch (error) {
    console.error("snapshot read failed for " + table, safeMessage(error));
    return [];
  }
}

/** Keeps credentials out of anything we log. */
function safeMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/([?&]key=)[^&\s]+/gi, "$1[redacted]").slice(0, 300);
}

/** Today as a plain date, which is what settlements_ledger.due_date holds. */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysOverdue(dueDate: string | null): number {
  if (!dueDate) return 0;
  const due = Date.parse(dueDate + "T00:00:00Z");
  if (!Number.isFinite(due)) return 0;
  const today = Date.parse(todayIso() + "T00:00:00Z");
  const days = Math.floor((today - due) / DAY_MS);
  return days > 0 ? days : 0;
}

function totalStock(product: ProductRow): number {
  let total = 0;
  for (const value of Object.values(product.stockByWarehouse)) total += value;
  return total;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatAmount(value: number): string {
  return round2(value).toFixed(2);
}

function sumAmount(rows: SettlementRow[]): number {
  let total = 0;
  for (const row of rows) total += row.amountHkd;
  return total;
}

function includesAny(text: string, words: readonly string[]): boolean {
  return words.some((word) => text.includes(word));
}

function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const list: string[] = [];
  for (const item of value) {
    const text = typeof item === "string" ? item.trim() : "";
    if (text) list.push(text);
  }
  return list;
}

function readStockMap(value: unknown): Record<string, number> {
  const record = asRecord(value);
  const map: Record<string, number> = {};
  if (!record) return map;
  for (const key of Object.keys(record)) map[key] = readNumber(record[key]);
  return map;
}

const REGEX_SPECIALS = ".*+?^$()[]{}|\\";

/** Escapes a literal (a SKU) so it can sit inside a RegExp source string. */
function escapeRegExp(value: string): string {
  let out = "";
  for (const char of value) {
    out += REGEX_SPECIALS.includes(char) ? "\\" + char : char;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Caller identity
// ---------------------------------------------------------------------------

async function loadUserId(config: RestConfig, token: string): Promise<string | null> {
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!anonKey) return null;

  const response = await fetch(config.url + "/auth/v1/user", {
    headers: { apikey: anonKey, Authorization: "Bearer " + token },
  });
  if (response.status !== 200) return null;

  const data: unknown = await response.json();
  const user = asRecord(data);
  const id = user ? readString(user.id) : "";
  return id ? id : null;
}

async function loadRole(
  config: RestConfig,
  workspaceId: string,
  userId: string,
): Promise<string | null> {
  const path =
    "/rest/v1/workspace_members?workspace_id=eq." +
    encodeURIComponent(workspaceId) +
    "&user_id=eq." +
    encodeURIComponent(userId) +
    "&select=role";

  const response = await fetch(config.url + path, { headers: restHeaders(config) });
  if (!response.ok) return null;

  const data: unknown = await response.json();
  if (!Array.isArray(data) || data.length === 0) return null;
  const row = asRecord(data[0]);
  return row ? readString(row.role) : null;
}

// ---------------------------------------------------------------------------
// Workspace snapshot (read-only)
// ---------------------------------------------------------------------------

async function loadSnapshot(config: RestConfig, workspaceId: string): Promise<Snapshot> {
  const scope: Record<string, string> = {
    workspace_id: "eq." + workspaceId,
    limit: String(SNAPSHOT_LIMIT),
  };

  const [crmRows, productRows, settlementRows] = await Promise.all([
    safeList(config, "crm_entities", {
      ...scope,
      select: "id,code,type,name,status",
    }),
    safeList(config, "commerce_products", {
      ...scope,
      select: "sku,name,unit_price_hkd,unit_cost_hkd,stock_by_warehouse,reorder_threshold,status",
    }),
    // Unpaid first, oldest due date first: the rows the operator is most
    // likely to be chasing are the ones that fit in the fifteen slots.
    safeList(config, "settlements_ledger", {
      ...scope,
      select: "id,category,direction,entity_name,amount_hkd,due_date,status",
      status: "neq.paid",
      order: "due_date.asc",
    }),
  ]);

  const crm: CrmRow[] = [];
  for (const row of crmRows) {
    const id = readString(row.id);
    if (!id) continue;
    crm.push({
      id,
      code: readString(row.code),
      type: readString(row.type),
      name: readString(row.name),
      status: readString(row.status),
    });
  }

  const products: ProductRow[] = [];
  for (const row of productRows) {
    const sku = readString(row.sku);
    if (!sku) continue;
    products.push({
      sku,
      name: readString(row.name),
      unitPriceHkd: readNumber(row.unit_price_hkd),
      unitCostHkd: readNumber(row.unit_cost_hkd),
      stockByWarehouse: readStockMap(row.stock_by_warehouse),
      reorderThreshold: Math.max(0, Math.round(readNumber(row.reorder_threshold))),
      status: readString(row.status) || "active",
    });
  }

  const settlements: SettlementRow[] = [];
  for (const row of settlementRows) {
    const id = readString(row.id);
    if (!id) continue;
    const dueDate = readString(row.due_date);
    settlements.push({
      id,
      category: readString(row.category),
      direction: readString(row.direction),
      entityName: readString(row.entity_name),
      amountHkd: readNumber(row.amount_hkd),
      dueDate: dueDate ? dueDate : null,
      status: readString(row.status),
    });
  }

  return { crm, products, settlements };
}

// ---------------------------------------------------------------------------
// Gemini
// ---------------------------------------------------------------------------

function buildGeminiPrompt(prompt: string, snapshot: Snapshot): string {
  return [
    "You are the operations assistant inside a Hong Kong trading company's CRM dashboard.",
    "Turn the operator request into ONE draft that the operator will review and confirm.",
    "Nothing you output is executed automatically, so it must be precise and use only the data below.",
    "",
    "Answer with a single JSON object and nothing else: no prose, no markdown, no code fences.",
    'The shape is {"type":"...","title":"short human title","summary":"one or two sentences","findings":{"crm":["..."],"commerce":["..."],"finance":["..."]},"payload":{...}}.',
    'Choose exactly one "type" value out of: quotation_draft, overdue_reminder, reorder_po, boss_brief.',
    'payload for quotation_draft: {"clientEntityId":"","clientName":"","warehouseId":"","lines":[{"sku":"","quantity":1}],"notes":""}',
    'payload for overdue_reminder: {"settlementId":"","entityName":"","message":"","whatsapp":""}',
    'payload for reorder_po: {"description":"","supplierEntityId":"","lines":[{"sku":"","quantity":1,"unitCostHkd":0}]}',
    'payload for boss_brief: {"text":""}',
    "",
    "Rules:",
    "- All three findings arrays must be present; use [] when a section has nothing to say.",
    "- Every number must be a JSON number, never a string.",
    "- Use only entity ids, SKUs, settlement ids and warehouse ids that appear in the snapshot. Never invent one.",
    "- A quotation line is a SKU plus a positive integer quantity; the price comes from the catalogue.",
    "- A purchase order line carries the catalogue cost per unit.",
    "- The overdue reminder message must be short and bilingual: English first, then Traditional Chinese.",
    "- If the request is vague, answer with boss_brief and summarise what the snapshot shows.",
    "",
    "WORKSPACE SNAPSHOT (read-only, at most fifteen rows per source):",
    JSON.stringify(snapshot),
    "",
    "OPERATOR REQUEST:",
    prompt,
  ].join("\n");
}

function readGeminiText(data: unknown): string {
  const root = asRecord(data);
  const candidates = root && Array.isArray(root.candidates) ? root.candidates : [];
  const first = candidates.length > 0 ? asRecord(candidates[0]) : null;
  const content = first ? asRecord(first.content) : null;
  const parts = content && Array.isArray(content.parts) ? content.parts : [];
  const part = parts.length > 0 ? asRecord(parts[0]) : null;
  return part ? readString(part.text) : "";
}

/**
 * Extracts the JSON object from the model's answer. Taking the span from the
 * first brace to the last one drops prose around it and the code fences some
 * models wrap answers in, without having to trust the framing.
 */
function parseJsonObject(text: string): unknown {
  const cleaned = text.trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Asks Gemini for a draft. Every failure - no key, timeout, non-200, prose
 * instead of JSON, JSON that does not match the contract - returns null so the
 * caller can fall back. The assistant never fails the request.
 */
async function askGemini(prompt: string, snapshot: Snapshot): Promise<Draft | null> {
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
  try {
    const response = await fetch(GEMINI_ENDPOINT + "?key=" + encodeURIComponent(apiKey), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: buildGeminiPrompt(prompt, snapshot) }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      console.error("gemini call failed with status " + response.status);
      return null;
    }

    const data: unknown = await response.json();
    const text = readGeminiText(data);
    if (!text) return null;

    return normalizeDraft(parseJsonObject(text));
  } catch (error) {
    console.error("gemini call failed", safeMessage(error));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Draft validation
// ---------------------------------------------------------------------------

function isDraftType(value: string): value is DraftType {
  return (DRAFT_TYPES as readonly string[]).includes(value);
}

function normalizeFindings(value: unknown): Findings {
  const record = asRecord(value) ?? {};
  return {
    crm: readStringList(record.crm),
    commerce: readStringList(record.commerce),
    finance: readStringList(record.finance),
  };
}

function readQuoteLines(value: unknown): QuoteLine[] {
  if (!Array.isArray(value)) return [];
  const lines: QuoteLine[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (!row) continue;
    const sku = readString(row.sku).trim();
    const quantity = Math.round(readNumber(row.quantity));
    if (!sku || quantity < 1) continue;
    lines.push({ sku, quantity });
  }
  return lines;
}

function readReorderLines(value: unknown): ReorderLine[] {
  if (!Array.isArray(value)) return [];
  const lines: ReorderLine[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (!row) continue;
    const sku = readString(row.sku).trim();
    const quantity = Math.round(readNumber(row.quantity));
    if (!sku || quantity < 1) continue;
    lines.push({ sku, quantity, unitCostHkd: Math.max(0, round2(readNumber(row.unitCostHkd))) });
  }
  return lines;
}

function defaultTitle(type: DraftType): string {
  if (type === "quotation_draft") return "Quotation draft";
  if (type === "overdue_reminder") return "Overdue reminder";
  if (type === "reorder_po") return "Reorder purchase order";
  return "Workspace brief";
}

function defaultReorderDescription(lineCount: number): string {
  return "Purchase order draft for " + lineCount + " SKU(s) at or below their reorder threshold.";
}

/**
 * Coerces a payload to the contract, or returns null when it cannot be made to
 * fit. Numbers are read through readNumber, so a model that answers "12"
 * instead of 12 still produces a contract-correct draft.
 */
function normalizePayload(type: DraftType, value: unknown): Record<string, unknown> | null {
  const payload = asRecord(value);
  if (!payload) return null;

  if (type === "quotation_draft") {
    const lines = readQuoteLines(payload.lines);
    if (lines.length === 0) return null;
    return {
      clientEntityId: readString(payload.clientEntityId),
      clientName: readString(payload.clientName),
      warehouseId: readString(payload.warehouseId) || DEFAULT_WAREHOUSE,
      lines,
      notes: readString(payload.notes),
    };
  }

  if (type === "overdue_reminder") {
    const settlementId = readString(payload.settlementId);
    const message = readString(payload.message).trim();
    if (!settlementId || !message) return null;
    return {
      settlementId,
      entityName: readString(payload.entityName),
      message,
      whatsapp: readString(payload.whatsapp).trim() || message,
    };
  }

  if (type === "reorder_po") {
    const lines = readReorderLines(payload.lines);
    if (lines.length === 0) return null;
    return {
      description: readString(payload.description) || defaultReorderDescription(lines.length),
      supplierEntityId: readString(payload.supplierEntityId),
      lines,
    };
  }

  const text = readString(payload.text).trim();
  if (!text) return null;
  return { text };
}

function normalizeDraft(raw: unknown): Draft | null {
  const record = asRecord(raw);
  if (!record) return null;

  const type = readString(record.type);
  if (!isDraftType(type)) return null;

  const payload = normalizePayload(type, record.payload);
  if (!payload) return null;

  return {
    type,
    title: readString(record.title).trim() || defaultTitle(type),
    summary: readString(record.summary).trim(),
    findings: normalizeFindings(record.findings),
    payload,
  };
}

// ---------------------------------------------------------------------------
// Deterministic fallback
// ---------------------------------------------------------------------------

function detectIntent(prompt: string): DraftType {
  const text = prompt.toLowerCase();
  if (includesAny(text, OVERDUE_WORDS)) return "overdue_reminder";
  if (includesAny(text, REORDER_WORDS)) return "reorder_po";
  if (includesAny(text, QUOTE_WORDS)) return "quotation_draft";
  return "boss_brief";
}

/** The active product holding the least stock; the first one on a tie. */
function lowestStockProduct(products: ProductRow[]): ProductRow | null {
  let best: ProductRow | null = null;
  let bestStock = Number.POSITIVE_INFINITY;
  for (const product of products) {
    const stock = totalStock(product);
    if (stock < bestStock) {
      best = product;
      bestStock = stock;
    }
  }
  return best;
}

function clampQuantity(raw: string): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(parsed, 100000);
}

function detectQuantity(prompt: string, product: ProductRow | null): number {
  const withUnits = /(\d{1,6})\s*(units?|pcs|pieces|件|個)/i.exec(prompt);
  if (withUnits) return clampQuantity(withUnits[1]);

  if (product && product.sku) {
    const text = prompt.toLowerCase();
    const escaped = escapeRegExp(product.sku.toLowerCase());
    const beforeSku = new RegExp("(\\d{1,6})\\s*[x×]?\\s*" + escaped).exec(text);
    if (beforeSku) return clampQuantity(beforeSku[1]);
    const afterSku = new RegExp(escaped + "\\s*[x×]?\\s*(\\d{1,6})").exec(text);
    if (afterSku) return clampQuantity(afterSku[1]);
  }

  const anyNumber = /(\d{1,6})/.exec(prompt);
  if (anyNumber) return clampQuantity(anyNumber[1]);
  return DEFAULT_QUANTITY;
}

/**
 * A warehouse named in the request wins; otherwise the location holding the
 * most of the quoted SKU; otherwise the default site.
 */
function detectWarehouse(
  prompt: string,
  products: ProductRow[],
  product: ProductRow | null,
): string {
  const text = prompt.toLowerCase();
  const known: string[] = [];
  for (const row of products) {
    for (const key of Object.keys(row.stockByWarehouse)) {
      if (key && known.indexOf(key) === -1) known.push(key);
    }
  }
  for (const key of known) {
    if (text.includes(key.toLowerCase())) return key;
  }

  if (product) {
    let best = "";
    let bestStock = 0;
    for (const key of Object.keys(product.stockByWarehouse)) {
      const stock = product.stockByWarehouse[key];
      if (stock > bestStock) {
        best = key;
        bestStock = stock;
      }
    }
    if (best) return best;
  }

  return DEFAULT_WAREHOUSE;
}

function buildQuotationDraft(snapshot: Snapshot, prompt: string): Draft {
  const text = prompt.toLowerCase();

  const clients = snapshot.crm.filter((row) => row.type === "client");
  const pool = clients.length > 0 ? clients : snapshot.crm;
  const client =
    pool.find((row) => row.name !== "" && text.includes(row.name.toLowerCase())) ?? pool[0] ?? null;

  const active = snapshot.products.filter((product) => product.status === "active");
  const mentioned = active.find(
    (product) => product.sku !== "" && text.includes(product.sku.toLowerCase()),
  );
  const product = mentioned ?? lowestStockProduct(active);

  const quantity = detectQuantity(prompt, product);
  const warehouseId = detectWarehouse(prompt, snapshot.products, product);
  const clientName = client ? client.name : "";
  const clientEntityId = client ? client.id : "";

  const lines: QuoteLine[] = product ? [{ sku: product.sku, quantity }] : [];

  const notes = product
    ? "Draft quotation for " +
      quantity +
      " x " +
      product.sku +
      " out of " +
      warehouseId +
      ". The catalogue price HKD " +
      formatAmount(product.unitPriceHkd) +
      " is indicative until the operator confirms it."
    : "There is no active product in this workspace yet, so this draft has no line items.";

  const findings: Findings = {
    crm: client
      ? [client.name + " (" + client.code + ", " + client.status + ")"]
      : ["No client record in the current snapshot."],
    commerce: product
      ? [
          product.sku +
            " - " +
            product.name +
            ": " +
            totalStock(product) +
            " unit(s) on hand across " +
            Object.keys(product.stockByWarehouse).length +
            " warehouse(s)",
          "Warehouse " +
            warehouseId +
            " holds " +
            (product.stockByWarehouse[warehouseId] ?? 0) +
            " unit(s) of " +
            product.sku,
        ]
      : ["No active product to quote."],
    finance: product
      ? [
          "Catalogue price HKD " +
            formatAmount(product.unitPriceHkd) +
            ", cost HKD " +
            formatAmount(product.unitCostHkd) +
            " per unit",
        ]
      : [],
  };

  return {
    type: "quotation_draft",
    title: clientName ? "Quotation draft - " + clientName : "Quotation draft",
    summary: clientName
      ? "Quotation draft for " +
        clientName +
        (product ? " covering " + quantity + " x " + product.sku : "") +
        "."
      : "Quotation draft with no client record available; review it before sending.",
    findings,
    payload: { clientEntityId, clientName, warehouseId, lines, notes },
  };
}

function pickOverdueTarget(
  overdue: SettlementRow[],
  unpaid: SettlementRow[],
  invoices: SettlementRow[],
  all: SettlementRow[],
): SettlementRow | null {
  if (overdue.length > 0) {
    return overdue.reduce((best, row) => (row.amountHkd > best.amountHkd ? row : best));
  }
  return unpaid[0] ?? invoices[0] ?? all[0] ?? null;
}

function buildOverdueDraft(snapshot: Snapshot): Draft {
  const invoices = snapshot.settlements.filter((row) => row.category === "client_invoice");
  const unpaid = invoices.filter((row) => row.status !== "paid");
  const overdue = unpaid.filter((row) => daysOverdue(row.dueDate) > 0);
  const target = pickOverdueTarget(overdue, unpaid, invoices, snapshot.settlements);

  if (!target) {
    return {
      type: "overdue_reminder",
      title: "Overdue reminder",
      summary: "There is no client invoice on file, so there is nothing to chase yet.",
      findings: {
        crm: [],
        commerce: [],
        finance: ["No client invoice in the current snapshot."],
      },
      payload: {
        settlementId: "",
        entityName: "",
        message: "There is no outstanding client invoice on file yet. 目前沒有未結清的客戶發票。",
        whatsapp: "",
      },
    };
  }

  const days = daysOverdue(target.dueDate);
  const amount = formatAmount(target.amountHkd);
  const timingEn =
    days > 0
      ? days + " day" + (days === 1 ? "" : "s") + " overdue"
      : "due " + (target.dueDate ?? "on receipt");
  const timingZh = days > 0 ? "已逾期 " + days + " 天" : "即將到期";

  const message =
    "Dear " +
    target.entityName +
    ", a gentle reminder that invoice " +
    target.id +
    " for HKD " +
    amount +
    " is " +
    timingEn +
    ". 您好，" +
    target.entityName +
    "，發票 " +
    target.id +
    " 金額 HKD " +
    amount +
    " " +
    timingZh +
    "，敬請安排付款，謝謝。";

  const whatsapp =
    "Hi " +
    target.entityName +
    ", invoice " +
    target.id +
    " · HKD " +
    amount +
    " · " +
    timingEn +
    ". 請安排付款，謝謝。";

  return {
    type: "overdue_reminder",
    title: "Overdue reminder - " + target.entityName,
    summary:
      "Reminder to " +
      target.entityName +
      " about invoice " +
      target.id +
      " (HKD " +
      amount +
      ")" +
      (days > 0 ? ", " + days + " days overdue." : ", not overdue yet."),
    findings: {
      crm: target.entityName ? [target.entityName] : [],
      commerce: [],
      finance: [
        "Invoice " +
          target.id +
          ": HKD " +
          amount +
          " with status " +
          (target.status || "unknown") +
          ", due " +
          (target.dueDate ?? "no due date"),
        overdue.length + " overdue client invoice(s) worth HKD " + formatAmount(sumAmount(overdue)),
      ],
    },
    payload: {
      settlementId: target.id,
      entityName: target.entityName,
      message,
      whatsapp,
    },
  };
}

function buildReorderDraft(snapshot: Snapshot): Draft {
  const lowStock = snapshot.products.filter(
    (product) => product.status === "active" && totalStock(product) <= product.reorderThreshold,
  );

  // The CRM row's code is the id the dashboard knows the entity by, so that
  // is what goes in the payload; the uuid is only a fallback for a row that
  // somehow has no code.
  const supplier = findSupplier(snapshot.crm);

  const lines: ReorderLine[] = lowStock.map((product) => {
    const onHand = totalStock(product);
    return {
      sku: product.sku,
      quantity: Math.max(product.reorderThreshold * 2 - onHand, 1),
      unitCostHkd: round2(product.unitCostHkd),
    };
  });

  const commerce = lowStock.map(
    (product) =>
      product.sku +
      " - " +
      product.name +
      ": " +
      totalStock(product) +
      " on hand, threshold " +
      product.reorderThreshold,
  );

  const description =
    lines.length > 0
      ? "Purchase order draft for " +
        lines.length +
        " SKU(s) at or below their reorder threshold, filled to twice the threshold."
      : "No active SKU is at or below its reorder threshold, so this purchase order has no lines.";

  return {
    type: "reorder_po",
    title: "Reorder purchase order",
    summary:
      lines.length > 0
        ? "Draft purchase order covering " + lines.length + " low-stock SKU(s)."
        : "Every active SKU is still above its reorder threshold.",
    findings: {
      crm: [
        supplier
          ? "Supplier: " + supplier.name + " (" + supplier.code + ")"
          : "No active supplier in the CRM for this purchase order.",
      ],
      commerce: commerce.length > 0 ? commerce : ["No active product below its threshold."],
      finance: [],
    },
    payload: {
      description,
      supplierEntityId: supplier ? supplier.code : "",
      lines,
    },
  };
}

/**
 * The supplier a purchase order should be billed to.
 *
 * Prefers an active supplier and falls back to any supplier row, because a
 * purchase order with no contact at all is worse than one pointed at a
 * supplier the operator then has to correct.
 */
function findSupplier(crm: CrmRow[]): CrmRow | null {
  const suppliers = crm.filter((row) => row.type === "supplier");
  if (suppliers.length === 0) return null;
  const active = suppliers.find((row) => row.status === "active");
  const chosen = active ?? suppliers[0];
  const code = chosen.code || chosen.id;
  if (!code) return null;
  return { ...chosen, code };
}

function buildBossBrief(snapshot: Snapshot): Draft {
  const moneyIn = sumAmount(snapshot.settlements.filter((row) => row.direction === "in"));
  const moneyOut = sumAmount(snapshot.settlements.filter((row) => row.direction === "out"));
  const overdueInvoices = snapshot.settlements.filter(
    (row) =>
      row.category === "client_invoice" && row.status !== "paid" && daysOverdue(row.dueDate) > 0,
  );
  const lowStock = snapshot.products.filter(
    (product) => product.status === "active" && totalStock(product) <= product.reorderThreshold,
  );
  const pendingPayouts = snapshot.settlements.filter(
    (row) =>
      (row.category === "kol_payout" || row.category === "staff_payout") && row.status !== "paid",
  );

  const text =
    "Open money in is HKD " +
    formatAmount(moneyIn) +
    " and money out is HKD " +
    formatAmount(moneyOut) +
    ". " +
    overdueInvoices.length +
    " client invoice(s) are overdue, worth HKD " +
    formatAmount(sumAmount(overdueInvoices)) +
    ". " +
    lowStock.length +
    " active SKU(s) are at or below their reorder threshold. " +
    pendingPayouts.length +
    " payout(s) are still pending.";

  return {
    type: "boss_brief",
    title: "Workspace brief",
    summary:
      overdueInvoices.length +
      " overdue invoice(s), " +
      lowStock.length +
      " low-stock SKU(s) and " +
      pendingPayouts.length +
      " pending payout(s) in the current snapshot.",
    findings: {
      crm: [snapshot.crm.length + " entity record(s) in scope"],
      commerce:
        lowStock.length > 0
          ? lowStock.map((product) => product.sku + ": " + totalStock(product) + " on hand")
          : ["No active SKU below its threshold."],
      finance: [
        "Money in HKD " + formatAmount(moneyIn) + " / money out HKD " + formatAmount(moneyOut),
        "Overdue: HKD " + formatAmount(sumAmount(overdueInvoices)),
        "Pending payouts: " + pendingPayouts.length,
      ],
    },
    payload: { text },
  };
}

function buildDeterministicDraft(snapshot: Snapshot, prompt: string): Draft {
  const type = detectIntent(prompt);
  if (type === "overdue_reminder") return buildOverdueDraft(snapshot);
  if (type === "reorder_po") return buildReorderDraft(snapshot);
  if (type === "quotation_draft") return buildQuotationDraft(snapshot, prompt);
  return buildBossBrief(snapshot);
}

// ---------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------

/** The only write this function performs: one row recording the draft. */
async function insertAudit(config: RestConfig, row: Record<string, unknown>): Promise<string> {
  const response = await fetch(config.url + "/rest/v1/ai_drafts_audit", {
    method: "POST",
    headers: {
      ...restHeaders(config),
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(row),
  });
  if (!response.ok) {
    throw new Error("audit insert failed with status " + response.status);
  }

  const data: unknown = await response.json();
  const rows = Array.isArray(data) ? data : [];
  const first = rows.length > 0 ? asRecord(rows[0]) : null;
  const id = first ? readString(first.id) : "";
  if (!id) throw new Error("audit insert returned no id");
  return id;
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  }

  const config = readConfig();
  if (!config) {
    return jsonResponse({ ok: false, error: "server_misconfigured" }, 500);
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "bad_request" }, 400);
  }

  const body = asRecord(raw);
  if (!body) {
    return jsonResponse({ ok: false, error: "bad_request" }, 400);
  }

  const token = readBearerToken(request);
  if (!token) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  const workspaceId = readString(body.workspaceId).trim();
  const prompt = readString(body.prompt).trim();
  const sourceChannel = readString(body.sourceChannel).trim() || "drawer";

  try {
    const userId = await loadUserId(config, token);
    if (!userId) {
      return jsonResponse({ ok: false, error: "unauthorized" }, 401);
    }

    if (!workspaceId || !prompt) {
      return jsonResponse({ ok: false, error: "bad_request" }, 400);
    }

    const role = await loadRole(config, workspaceId, userId);
    if (!role || !WRITE_ROLES.includes(role)) {
      return jsonResponse({ ok: false, error: "forbidden" }, 403);
    }

    const snapshot = await loadSnapshot(config, workspaceId);

    // The model is an accelerator, not a dependency: anything it cannot do
    // falls through to the deterministic parser with dryRun set.
    const aiDraft = await askGemini(prompt, snapshot);
    const draft = aiDraft ?? buildDeterministicDraft(snapshot, prompt);
    const dryRun = aiDraft === null;

    const draftId = await insertAudit(config, {
      workspace_id: workspaceId,
      source_channel: sourceChannel,
      raw_input: prompt,
      draft_type: draft.type,
      draft_payload: draft,
      status: "pending",
    });

    return jsonResponse({ ok: true, draftId, dryRun, draft }, 200);
  } catch (error) {
    console.error("ultimate-pa failed", safeMessage(error));
    return jsonResponse({ ok: false, error: "server_error" }, 500);
  }
});

export {};
