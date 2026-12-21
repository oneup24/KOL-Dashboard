/**
 * parse-business-docs — Drop-In AI Onboarding (Supabase Edge Function).
 *
 * Reads 1-10 quotations / invoices (PDF or photo, parsed strictly in memory)
 * and returns structured clients, products, invoice drafts and an optional
 * company issuer profile for Boss approval in the dashboard.
 *
 * The caller must present a valid Supabase user JWT. Raw document bytes are
 * never persisted: the only audit row records filenames, counts and a short
 * extracted summary. Provider secrets and tokens are redacted from logs.
 *
 * Plain fetch plus AbortController only, so the function has no dependencies.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey",
  "Access-Control-Max-Age": "86400",
};

const AUTH_TIMEOUT_MS = 8000;
const AI_TIMEOUT_MS = 30000;
const AUDIT_TIMEOUT_MS = 4000;

const MAX_FILES = 10;
const MAX_DECODED_BYTES = 5242880;
const MAX_ROWS = 300;

const ALLOWED_MIME_TYPES: readonly string[] = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
];

const AUDIT_ROLES: readonly string[] = ["owner", "admin", "member"];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FENCE = String.fromCharCode(96).repeat(3);

const AI_NOT_CONFIGURED_MESSAGE =
  "Configure MINIMAX_API_KEY (or OPENROUTER_API_KEY) in Supabase Edge Function Secrets to enable AI document parsing.";

const EXTRACTION_PROMPT = [
  "You are an accounting clerk for a Hong Kong sole proprietor. Read ALL uploaded documents (quotations, invoices, receipts, delivery notes — Traditional Chinese and/or English).",
  "",
  "Rules:",
  "1. Distinguish the ISSUER (seller / our company) from the CUSTOMER (buyer / client). The issuer's name, address, phone, email, bank and FPS details belong in companyProfile; the buyer belongs in clients and invoice.clientName. Never put our own company in clients.",
  "2. Return every distinct customer (buyer) as a client in clients. Every invoice.clientName MUST exactly match one of the names in clients.",
  "2a. Capture ALL distinct people mentioned on the buyer side — including ATTN, Contact Person, billing and AP / accounting contacts — in clients[].contacts (name, role if visible, whatsapp, email). Keep top-level contactPerson / whatsapp / email populated from the primary contact for backward compatibility.",
  "3. Deduplicate repeated clients and products across all uploaded documents. Do not double-count totals.",
  "4. All monetary values are numeric HKD without currency symbols or commas. Use 0 if a value is unreadable. totalAmountHkd is the customer's total billed amount across the documents when visible.",
  "5. Dates use YYYY-MM-DD when readable; omit a date you cannot read.",
  "6. likelyStatus is \"paid\" only when the document is marked paid / receipt / 已付款 / 收據 / settled; otherwise use \"open_ar\".",
  "6a. docType classifies each document strictly: QUOTATION / 報價單 / QT / QM -> \"quotation\"; RECEIPT / 收據 / marked PAID / 已付款 -> \"receipt\"; otherwise -> \"invoice\".",
  "6b. sourceFileName is the exact filename of the uploaded file this document came from (use the file labels supplied before each uploaded file).",
  "6c. lineItems lists each line on the document with name, qty, unitPriceHkd and amountHkd. Preserve the exact description, quantity, unit price and line amount shown on the document, even for service lines with no product SKU. Omit lineItems only when none are readable.",
  "6d. companyProfile.accentColor is the dominant header, bar or table hex colour seen on the document, formatted #rrggbb (for example \"#0f172a\"). Omit it when no colour is clear.",
  "6e. companyProfile.headerStyle is \"split\" (logo/company left and title/reference right), \"centered\" (stacked and centered) or \"banner\" (full-width coloured bar across the top). Omit it if unclear.",
  "6f. companyProfile.terms is the verbatim Terms & Conditions / 條款及細則 text on the document, preserving line breaks; omit it when none is visible.",
  "6g. companyProfile.detectedBlocks is the top-to-bottom order of sections visible on the document, using only: header, bill_to, custom_fields, line_items, totals, bank_details, terms, signature, paid_stamp.",
  "6h. companyProfile.suggestedCustomFields lists extra metadata labels visible outside the standard fields (for example Job Description, Contact Person, PO No., Delivery Address, Remarks), each as {\"label\": \"...\", \"defaultValue\": \"...\"}; return at most 12 fields.",
  "7. Output ONLY a single valid JSON object with this exact shape and no extra text, no markdown:",
  "{",
  "  \"clients\": [{\"name\": \"...\", \"contactPerson\": \"...\", \"whatsapp\": \"...\", \"email\": \"...\", \"contacts\": [{\"name\": \"...\", \"role\": \"...\", \"whatsapp\": \"...\", \"email\": \"...\"}], \"totalAmountHkd\": 0, \"notes\": \"...\"}],",
  "  \"products\": [{\"sku\": \"...\", \"name\": \"...\", \"unitPriceHkd\": 0, \"unitCostHkd\": 0}],",
  "  \"invoices\": [{\"referenceNo\": \"...\", \"clientName\": \"...\", \"docType\": \"quotation\", \"sourceFileName\": \"...\", \"issueDate\": \"YYYY-MM-DD\", \"dueDate\": \"YYYY-MM-DD\", \"amountHkd\": 0, \"likelyStatus\": \"open_ar\", \"description\": \"...\", \"lineItems\": [{\"name\": \"...\", \"qty\": 1, \"unitPriceHkd\": 0, \"amountHkd\": 0}]}],",
  "  \"companyProfile\": {\"brandName\": \"...\", \"address\": \"...\", \"phone\": \"...\", \"email\": \"...\", \"bankName\": \"...\", \"accountName\": \"...\", \"accountRef\": \"...\", \"paymentTerms\": \"...\", \"accentColor\": \"#0f172a\", \"headerStyle\": \"split\", \"terms\": \"...\", \"detectedBlocks\": [\"header\", \"bill_to\", \"line_items\", \"totals\"], \"suggestedCustomFields\": [{\"label\": \"Job Description\", \"defaultValue\": \"...\"}]}",
  "}",
  "Omit optional fields you cannot read. Use empty arrays when there is nothing to report.",
].join("\n");

interface AuthConfig {
  url: string;
  key: string;
}

interface UploadFile {
  name: string;
  mimeType: string;
  base64: string;
}

interface ExtractedContact {
  name: string;
  role?: string;
  whatsapp?: string;
  email?: string;
}

interface ExtractedLineItem {
  name: string;
  qty?: number;
  unitPriceHkd?: number;
  amountHkd?: number;
}

interface ExtractedClient {
  name: string;
  contactPerson?: string;
  whatsapp?: string;
  email?: string;
  contacts?: ExtractedContact[];
  totalAmountHkd?: number;
  notes?: string;
}

interface ExtractedProduct {
  sku?: string;
  name: string;
  unitPriceHkd: number;
  unitCostHkd?: number;
}

interface ExtractedInvoice {
  referenceNo?: string;
  clientName: string;
  docType: "quotation" | "invoice" | "receipt";
  sourceFileName?: string;
  issueDate?: string;
  dueDate?: string;
  amountHkd: number;
  likelyStatus: "paid" | "open_ar";
  description: string;
  lineItems?: ExtractedLineItem[];
}

type ExtractedHeaderStyle = "split" | "centered" | "banner";

type ExtractedBlockType =
  | "header"
  | "bill_to"
  | "custom_fields"
  | "line_items"
  | "totals"
  | "bank_details"
  | "terms"
  | "signature"
  | "paid_stamp";

interface ExtractedSuggestedCustomField {
  label: string;
  defaultValue?: string;
}

interface ExtractedCompanyProfile {
  brandName?: string;
  address?: string;
  phone?: string;
  email?: string;
  bankName?: string;
  accountName?: string;
  accountRef?: string;
  paymentTerms?: string;
  accentColor?: string;
  headerStyle?: ExtractedHeaderStyle;
  terms?: string;
  detectedBlocks?: ExtractedBlockType[];
  suggestedCustomFields?: ExtractedSuggestedCustomField[];
}

interface ExtractedOnboardingData {
  clients: ExtractedClient[];
  products: ExtractedProduct[];
  invoices: ExtractedInvoice[];
  companyProfile?: ExtractedCompanyProfile;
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

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Keeps keys, tokens and JWTs out of anything we log. */
function safeMessage(error: unknown): string {
  let text = error instanceof Error ? error.message : String(error);
  const secrets = [
    Deno.env.get("MINIMAX_API_KEY"),
    Deno.env.get("OPENROUTER_API_KEY"),
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    Deno.env.get("SUPABASE_ANON_KEY"),
  ];
  for (const secret of secrets) {
    if (secret && secret.length >= 4) text = text.split(secret).join("[redacted]");
  }
  text = text.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]");
  text = text.replace(/eyJ[A-Za-z0-9._-]{8,}/g, "[redacted]");
  text = text.replace(/([?&](?:token|key|apikey)=)[^&\s]+/gi, "$1[redacted]");
  return text.slice(0, 300);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Caller identity
// ---------------------------------------------------------------------------

function readAuthConfig(): AuthConfig | null {
  const url = Deno.env.get("SUPABASE_URL");
  const key =
    Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ""), key };
}

function readBearerToken(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : "";
}

/** Validates the caller's JWT with the Auth API and returns the user id. */
async function verifyCaller(config: AuthConfig, token: string): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(
      config.url + "/auth/v1/user",
      { headers: { apikey: config.key, Authorization: "Bearer " + token } },
      AUTH_TIMEOUT_MS,
    );
    if (!response.ok) {
      await response.text().catch(() => "");
      return null;
    }
    const data: unknown = await response.json();
    const user = asRecord(data);
    const id = user ? readString(user.id).trim() : "";
    return id ? id : null;
  } catch (error) {
    console.error("auth check failed", safeMessage(error));
    return null;
  }
}

// ---------------------------------------------------------------------------
// Upload validation
// ---------------------------------------------------------------------------

function cleanBase64(raw: string): string {
  const trimmed = raw.trim();
  if (/^data:[^,]*;base64,/i.test(trimmed)) {
    const comma = trimmed.indexOf(",");
    if (comma >= 0) return trimmed.slice(comma + 1).replace(/\s+/g, "");
  }
  return trimmed.replace(/\s+/g, "");
}

function sanitizeFileName(raw: string, index: number): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
  return cleaned || "document-" + (index + 1);
}

function parseUploadFiles(
  raw: unknown,
): { ok: true; files: UploadFile[] } | { ok: false; reason: string } {
  if (!Array.isArray(raw)) return { ok: false, reason: "bad_request" };
  if (raw.length < 1) return { ok: false, reason: "bad_request" };
  if (raw.length > MAX_FILES) return { ok: false, reason: "too_many_files" };

  const files: UploadFile[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = asRecord(raw[index]);
    if (!item) return { ok: false, reason: "bad_request" };

    const mimeType = readString(item.mimeType).trim().toLowerCase();
    if (!ALLOWED_MIME_TYPES.includes(mimeType)) {
      return { ok: false, reason: "unsupported_file_type" };
    }

    const base64 = cleanBase64(readString(item.base64));
    if (!base64) return { ok: false, reason: "empty_file" };
    if (Math.floor(base64.length * 0.75) > MAX_DECODED_BYTES) {
      return { ok: false, reason: "file_too_large" };
    }
    if (!BASE64_PATTERN.test(base64)) return { ok: false, reason: "bad_request" };

    files.push({
      name: sanitizeFileName(readString(item.name), index),
      mimeType,
      base64,
    });
  }
  return { ok: true, files };
}

// ---------------------------------------------------------------------------
// Multimodal AI adapters
// ---------------------------------------------------------------------------

async function callMinimax(apiKey: string, files: UploadFile[]): Promise<string | null> {
  const base = (
    Deno.env.get("MINIMAX_BASE_URL") || "https://api.minimax.io/anthropic"
  ).replace(/\/+$/, "");
  const envModel = (Deno.env.get("MINIMAX_MODEL") || "").trim();
  const models = envModel ? [envModel] : ["MiniMax-M3.1-Flash", "MiniMax-M4-Highspeed", "MiniMax-M4"];

  const content: Record<string, unknown>[] = [];
  for (const file of files) {
    content.push({ type: "text", text: "Uploaded file: " + file.name });
    if (file.mimeType === "application/pdf") {
      content.push({
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: file.base64 },
      });
    } else {
      content.push({
        type: "image",
        source: { type: "base64", media_type: file.mimeType, data: file.base64 },
      });
    }
  }
  content.push({ type: "text", text: EXTRACTION_PROMPT });

  for (const model of models) {
    try {
      const response = await fetchWithTimeout(
        base + "/v1/messages",
        {
          method: "POST",
          headers: {
            "x-api-key": apiKey,
            Authorization: "Bearer " + apiKey,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            max_tokens: 4096,
            thinking: { type: "adaptive" },
            output_config: { effort: "low" },
            messages: [{ role: "user", content }],
          }),
        },
        AI_TIMEOUT_MS,
      );
      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        console.error("minimax request failed", {
          model,
          status: response.status,
          body: safeMessage(errBody),
        });
        continue;
      }

      const data: unknown = await response.json();
      const root = asRecord(data);
      const blocks = root && Array.isArray(root.content) ? root.content : [];
      const parts: string[] = [];
      for (const block of blocks) {
        const record = asRecord(block);
        if (!record || record.type !== "text") continue;
        const text = readString(record.text);
        if (text) parts.push(text);
      }
      const joined = parts.join("\n").trim();
      if (joined) return joined;
    } catch (error) {
      console.error("minimax request threw", { model, error: safeMessage(error) });
    }
  }
  return null;
}

async function callOpenRouter(apiKey: string, files: UploadFile[]): Promise<string | null> {
  const model = Deno.env.get("AI_MODEL") || "google/gemini-2.5-flash";

  const content: Record<string, unknown>[] = [];
  for (const file of files) {
    content.push({ type: "text", text: "Uploaded file: " + file.name });
    const dataUri = "data:" + file.mimeType + ";base64," + file.base64;
    if (file.mimeType === "application/pdf") {
      content.push({
        type: "file",
        file: { filename: file.name, file_data: dataUri },
      });
    } else {
      content.push({
        type: "image_url",
        image_url: { url: dataUri },
      });
    }
  }
  content.push({ type: "text", text: EXTRACTION_PROMPT });

  try {
    const response = await fetchWithTimeout(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          max_tokens: 8192,
          messages: [{ role: "user", content }],
        }),
      },
      AI_TIMEOUT_MS,
    );
    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      console.error("openrouter request failed", {
        model,
        status: response.status,
        body: safeMessage(errBody),
      });
      return null;
    }

    const data: unknown = await response.json();
    const root = asRecord(data);
    const choices = root && Array.isArray(root.choices) ? root.choices : [];
    const first = choices.length > 0 ? asRecord(choices[0]) : null;
    const message = first ? asRecord(first.message) : null;
    if (!message) return null;

    if (typeof message.content === "string") {
      const trimmed = message.content.trim();
      return trimmed || null;
    }
    if (Array.isArray(message.content)) {
      const parts: string[] = [];
      for (const part of message.content) {
        const record = asRecord(part);
        if (!record) continue;
        const text = readString(record.text);
        if (text) parts.push(text);
      }
      const joined = parts.join("\n").trim();
      return joined || null;
    }
    return null;
  } catch (error) {
    console.error("openrouter request threw", safeMessage(error));
    return null;
  }
}

// ---------------------------------------------------------------------------
// Model output parsing & sanitisation
// ---------------------------------------------------------------------------

function stripFences(raw: string): string {
  let text = raw.trim();
  if (text.startsWith(FENCE)) {
    const newline = text.indexOf("\n");
    text = newline >= 0 ? text.slice(newline + 1) : text.slice(FENCE.length);
  }
  const closing = text.lastIndexOf(FENCE);
  if (closing >= 0) text = text.slice(0, closing);
  return text.trim();
}

function parseModelJson(raw: string): Record<string, unknown> | null {
  const text = stripFences(raw);
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return asRecord(parsed);
  } catch {
    return null;
  }
}

function looksLikeExtraction(record: Record<string, unknown>): boolean {
  return (
    Array.isArray(record.clients) ||
    Array.isArray(record.products) ||
    Array.isArray(record.invoices)
  );
}

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function cleanEmail(value: unknown): string {
  const email = cleanText(value, 160);
  return EMAIL_PATTERN.test(email) ? email : "";
}

function sanitizeMoney(value: unknown): number | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return undefined;
    return Math.round(Math.max(0, value) * 100) / 100;
  }
  if (typeof value !== "string") return undefined;
  let text = value.trim();
  if (!text) return undefined;
  const negative = /^\(.*\)$/.test(text);
  text = text
    .replace(/[(),\s]/g, "")
    .replace(/^(?:HK\$|HKD|港幣|\$)/i, "")
    .replace(/(?:HKD|元)$/i, "");
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return undefined;
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return undefined;
  const amount = negative ? -parsed : parsed;
  return Math.round(Math.max(0, amount) * 100) / 100;
}

function sanitizeDate(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/.exec(value.trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return (
    String(year).padStart(4, "0") +
    "-" +
    String(month).padStart(2, "0") +
    "-" +
    String(day).padStart(2, "0")
  );
}

function sanitizeLikelyStatus(value: unknown): "paid" | "open_ar" {
  if (typeof value === "string" && value.trim().toLowerCase() === "paid") return "paid";
  return "open_ar";
}

function sanitizeDocType(value: unknown): "quotation" | "invoice" | "receipt" {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (normalized === "quotation") return "quotation";
  if (normalized === "receipt") return "receipt";
  return "invoice";
}

function sanitizeContacts(raw: unknown): ExtractedContact[] {
  const rows = Array.isArray(raw) ? raw : [];
  const contacts: ExtractedContact[] = [];
  const seen = new Set<string>();
  for (const entry of rows) {
    if (contacts.length >= 20) break;
    const row = asRecord(entry);
    if (!row) continue;
    const name = cleanText(row.name, 120);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const contact: ExtractedContact = { name };
    const role = cleanText(row.role, 80);
    if (role) contact.role = role;
    const whatsapp = cleanText(row.whatsapp, 40);
    if (whatsapp) contact.whatsapp = whatsapp;
    const email = cleanEmail(row.email);
    if (email) contact.email = email;
    contacts.push(contact);
  }
  return contacts;
}

function mergeContacts(existing: ExtractedContact[], incoming: ExtractedContact[]): void {
  for (const contact of incoming) {
    const key = contact.name.toLowerCase();
    const match = existing.find((candidate) => candidate.name.toLowerCase() === key);
    if (match) {
      if (!match.role && contact.role) match.role = contact.role;
      if (!match.whatsapp && contact.whatsapp) match.whatsapp = contact.whatsapp;
      if (!match.email && contact.email) match.email = contact.email;
      continue;
    }
    if (existing.length < 20) existing.push(contact);
  }
}

function sanitizeLineItems(raw: unknown): ExtractedLineItem[] {
  const rows = Array.isArray(raw) ? raw : [];
  const items: ExtractedLineItem[] = [];
  for (const entry of rows) {
    if (items.length >= 50) break;
    const row = asRecord(entry);
    if (!row) continue;
    const name = cleanText(row.name, 240);
    if (!name) continue;
    const item: ExtractedLineItem = { name };
    const qty = sanitizeMoney(row.qty);
    if (qty !== undefined) item.qty = qty;
    const unitPriceHkd = sanitizeMoney(row.unitPriceHkd);
    if (unitPriceHkd !== undefined) item.unitPriceHkd = unitPriceHkd;
    const amountHkd = sanitizeMoney(row.amountHkd);
    if (amountHkd !== undefined) item.amountHkd = amountHkd;
    items.push(item);
  }
  return items;
}

const HEADER_STYLES: ExtractedHeaderStyle[] = ["split", "centered", "banner"];
const DETECTED_BLOCK_TYPES: ExtractedBlockType[] = [
  "header",
  "bill_to",
  "custom_fields",
  "line_items",
  "totals",
  "bank_details",
  "terms",
  "signature",
  "paid_stamp",
];

function sanitizeAccentColor(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : undefined;
}

function sanitizeHeaderStyle(raw: unknown): ExtractedHeaderStyle | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  return (HEADER_STYLES as string[]).includes(value)
    ? (value as ExtractedHeaderStyle)
    : undefined;
}

function sanitizeTerms(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (!text) return undefined;
  return text.slice(0, 3000);
}

function sanitizeDetectedBlocks(raw: unknown): ExtractedBlockType[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const blocks: ExtractedBlockType[] = [];
  for (const entry of raw) {
    if (blocks.length >= 12) break;
    if (typeof entry !== "string") continue;
    const value = entry.trim().toLowerCase();
    if (!(DETECTED_BLOCK_TYPES as string[]).includes(value)) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    blocks.push(value as ExtractedBlockType);
  }
  return blocks.length > 0 ? blocks : undefined;
}

function sanitizeSuggestedFields(raw: unknown): ExtractedSuggestedCustomField[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const fields: ExtractedSuggestedCustomField[] = [];
  for (const entry of raw) {
    if (fields.length >= 12) break;
    const row = asRecord(entry);
    if (!row) continue;
    const label = cleanText(row.label, 80);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const field: ExtractedSuggestedCustomField = { label };
    const defaultValue = cleanText(row.defaultValue, 200);
    if (defaultValue) field.defaultValue = defaultValue;
    fields.push(field);
  }
  return fields.length > 0 ? fields : undefined;
}

function sanitizeCompanyProfile(raw: unknown): ExtractedCompanyProfile | undefined {
  const row = asRecord(raw);
  if (!row) return undefined;
  const profile: ExtractedCompanyProfile = {};
  const brandName = cleanText(row.brandName, 160);
  if (brandName) profile.brandName = brandName;
  const address = cleanText(row.address, 300);
  if (address) profile.address = address;
  const phone = cleanText(row.phone, 40);
  if (phone) profile.phone = phone;
  const email = cleanEmail(row.email);
  if (email) profile.email = email;
  const bankName = cleanText(row.bankName, 120);
  if (bankName) profile.bankName = bankName;
  const accountName = cleanText(row.accountName, 120);
  if (accountName) profile.accountName = accountName;
  const accountRef = cleanText(row.accountRef, 80);
  if (accountRef) profile.accountRef = accountRef;
  const paymentTerms = cleanText(row.paymentTerms, 200);
  if (paymentTerms) profile.paymentTerms = paymentTerms;
  const accentColor = sanitizeAccentColor(row.accentColor);
  if (accentColor) profile.accentColor = accentColor;
  const headerStyle = sanitizeHeaderStyle(row.headerStyle);
  if (headerStyle) profile.headerStyle = headerStyle;
  const terms = sanitizeTerms(row.terms);
  if (terms) profile.terms = terms;
  const detectedBlocks = sanitizeDetectedBlocks(row.detectedBlocks);
  if (detectedBlocks) profile.detectedBlocks = detectedBlocks;
  const suggestedCustomFields = sanitizeSuggestedFields(row.suggestedCustomFields);
  if (suggestedCustomFields) profile.suggestedCustomFields = suggestedCustomFields;
  return Object.keys(profile).length > 0 ? profile : undefined;
}

function sanitizeData(raw: Record<string, unknown>): ExtractedOnboardingData {
  const clients: ExtractedClient[] = [];
  const clientByName = new Map<string, ExtractedClient>();

  const rawClients = Array.isArray(raw.clients) ? raw.clients : [];
  for (const entry of rawClients) {
    if (clients.length >= MAX_ROWS) break;
    const row = asRecord(entry);
    if (!row) continue;
    const name = cleanText(row.name, 160);
    if (!name) continue;
    const key = name.toLowerCase();
    let contactPerson = cleanText(row.contactPerson, 120);
    let whatsapp = cleanText(row.whatsapp, 40);
    let email = cleanEmail(row.email);
    const totalAmountHkd = sanitizeMoney(row.totalAmountHkd);
    const notes = cleanText(row.notes, 400);
    const contacts = sanitizeContacts(row.contacts);
    if (contacts.length > 0) {
      if (!contactPerson) contactPerson = contacts[0].name;
      if (!whatsapp && contacts[0].whatsapp) whatsapp = contacts[0].whatsapp;
      if (!email && contacts[0].email) email = contacts[0].email;
    }

    const existing = clientByName.get(key);
    if (existing) {
      if (!existing.contactPerson && contactPerson) existing.contactPerson = contactPerson;
      if (!existing.whatsapp && whatsapp) existing.whatsapp = whatsapp;
      if (!existing.email && email) existing.email = email;
      if (contacts.length > 0) {
        existing.contacts = existing.contacts ?? [];
        mergeContacts(existing.contacts, contacts);
      }
      if (existing.totalAmountHkd === undefined && totalAmountHkd !== undefined) {
        existing.totalAmountHkd = totalAmountHkd;
      }
      if (!existing.notes && notes) existing.notes = notes;
      continue;
    }

    const client: ExtractedClient = { name };
    if (contactPerson) client.contactPerson = contactPerson;
    if (whatsapp) client.whatsapp = whatsapp;
    if (email) client.email = email;
    if (contacts.length > 0) {
      client.contacts = contacts;
      if (!client.contactPerson && contacts[0].name) client.contactPerson = contacts[0].name;
      if (!client.whatsapp && contacts[0].whatsapp) client.whatsapp = contacts[0].whatsapp;
      if (!client.email && contacts[0].email) client.email = contacts[0].email;
    }
    if (totalAmountHkd !== undefined) client.totalAmountHkd = totalAmountHkd;
    if (notes) client.notes = notes;
    clients.push(client);
    clientByName.set(key, client);
  }

  const products: ExtractedProduct[] = [];
  const productBySku = new Map<string, ExtractedProduct>();
  const productByName = new Map<string, ExtractedProduct>();

  const rawProducts = Array.isArray(raw.products) ? raw.products : [];
  for (const entry of rawProducts) {
    if (products.length >= MAX_ROWS) break;
    const row = asRecord(entry);
    if (!row) continue;
    const name = cleanText(row.name, 160);
    if (!name) continue;
    const sku = cleanText(row.sku, 40).toUpperCase();
    const unitPriceHkd = sanitizeMoney(row.unitPriceHkd) ?? 0;
    const unitCostHkd = sanitizeMoney(row.unitCostHkd);
    const skuKey = sku.toLowerCase();
    const nameKey = name.toLowerCase();

    const existing =
      (skuKey ? productBySku.get(skuKey) : undefined) ?? productByName.get(nameKey);
    if (existing) {
      if (!existing.sku && sku) {
        existing.sku = sku;
        productBySku.set(skuKey, existing);
      }
      if (existing.unitPriceHkd === 0 && unitPriceHkd > 0) {
        existing.unitPriceHkd = unitPriceHkd;
      }
      if (existing.unitCostHkd === undefined && unitCostHkd !== undefined) {
        existing.unitCostHkd = unitCostHkd;
      }
      continue;
    }

    const product: ExtractedProduct = { name, unitPriceHkd };
    if (sku) product.sku = sku;
    if (unitCostHkd !== undefined) product.unitCostHkd = unitCostHkd;
    products.push(product);
    productByName.set(nameKey, product);
    if (skuKey) productBySku.set(skuKey, product);
  }

  const invoices: ExtractedInvoice[] = [];
  const rawInvoices = Array.isArray(raw.invoices) ? raw.invoices : [];
  for (const entry of rawInvoices) {
    if (invoices.length >= MAX_ROWS) break;
    const row = asRecord(entry);
    if (!row) continue;
    const clientName = cleanText(row.clientName, 160);
    if (!clientName) continue;
    const referenceNo = cleanText(row.referenceNo, 80);
    const issueDate = sanitizeDate(row.issueDate);
    const dueDate = sanitizeDate(row.dueDate);
    const amountHkd = sanitizeMoney(row.amountHkd) ?? 0;
    const likelyStatus = sanitizeLikelyStatus(row.likelyStatus);
    const docType = sanitizeDocType(row.docType);
    const sourceFileName = cleanText(row.sourceFileName, 200);
    const lineItems = sanitizeLineItems(row.lineItems);
    const description =
      cleanText(row.description, 240) ||
      (referenceNo ? "Invoice " + referenceNo : "Imported invoice");

    const clientKey = clientName.toLowerCase();
    if (!clientByName.has(clientKey)) {
      if (clients.length >= MAX_ROWS) continue;
      const client: ExtractedClient = { name: clientName };
      clients.push(client);
      clientByName.set(clientKey, client);
    }

    const invoice: ExtractedInvoice = {
      clientName,
      docType,
      amountHkd,
      likelyStatus,
      description,
    };
    if (referenceNo) invoice.referenceNo = referenceNo;
    if (sourceFileName) invoice.sourceFileName = sourceFileName;
    if (issueDate) invoice.issueDate = issueDate;
    if (dueDate) invoice.dueDate = dueDate;
    if (lineItems.length > 0) invoice.lineItems = lineItems;
    invoices.push(invoice);
  }

  const data: ExtractedOnboardingData = { clients, products, invoices };
  const companyProfile = sanitizeCompanyProfile(raw.companyProfile);
  if (companyProfile) data.companyProfile = companyProfile;
  return data;
}

// ---------------------------------------------------------------------------
// Metadata-only audit trail (never stores file bytes)
// ---------------------------------------------------------------------------

async function insertAudit(
  config: AuthConfig,
  userId: string,
  workspaceId: string,
  fileNames: string[],
  provider: string,
  data: ExtractedOnboardingData,
): Promise<void> {
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  if (!serviceKey) return;
  if (!UUID_PATTERN.test(workspaceId)) return;

  try {
    const rolePath =
      "/rest/v1/workspace_members?workspace_id=eq." +
      encodeURIComponent(workspaceId) +
      "&user_id=eq." +
      encodeURIComponent(userId) +
      "&select=role";
    const roleResponse = await fetchWithTimeout(
      config.url + rolePath,
      { headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey } },
      AUDIT_TIMEOUT_MS,
    );
    if (!roleResponse.ok) {
      await roleResponse.text().catch(() => "");
      return;
    }
    const roleData: unknown = await roleResponse.json();
    const rows = Array.isArray(roleData) ? roleData : [];
    const first = rows.length > 0 ? asRecord(rows[0]) : null;
    const role = first ? readString(first.role) : "";
    if (!AUDIT_ROLES.includes(role)) return;

    const payload = {
      provider,
      fileCount: fileNames.length,
      counts: {
        clients: data.clients.length,
        products: data.products.length,
        invoices: data.invoices.length,
      },
      summary: {
        clients: data.clients.slice(0, 25).map((client) => client.name),
        products: data.products
          .slice(0, 25)
          .map((product) => (product.sku ? product.sku + " " + product.name : product.name)),
        invoices: data.invoices.slice(0, 25).map((invoice) => ({
          referenceNo: invoice.referenceNo ?? "",
          clientName: invoice.clientName,
          amountHkd: invoice.amountHkd,
          likelyStatus: invoice.likelyStatus,
        })),
        companyProfileDetected: Boolean(
          data.companyProfile && Object.keys(data.companyProfile).length > 0,
        ),
        brandName: data.companyProfile?.brandName ?? "",
      },
    };

    const auditResponse = await fetchWithTimeout(
      config.url + "/rest/v1/ai_drafts_audit",
      {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: "Bearer " + serviceKey,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          workspace_id: workspaceId,
          source_channel: "drop_in_onboarding",
          raw_input: ("filenames: " + fileNames.join(", ")).slice(0, 1000),
          draft_type: "doc_onboarding",
          draft_payload: payload,
          status: "pending",
        }),
      },
      AUDIT_TIMEOUT_MS,
    );
    if (!auditResponse.ok) {
      console.error("audit insert failed with status " + String(auditResponse.status));
    }
    await auditResponse.text().catch(() => "");
  } catch (error) {
    console.error("audit log failed", safeMessage(error));
  }
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, reason: "method_not_allowed" }, 405);
  }

  try {
    const config = readAuthConfig();
    if (!config) {
      return jsonResponse({ ok: false, reason: "server_misconfigured" }, 500);
    }

    const token = readBearerToken(request);
    if (!token) {
      return jsonResponse({ ok: false, reason: "unauthorized" }, 401);
    }
    const userId = await verifyCaller(config, token);
    if (!userId) {
      return jsonResponse({ ok: false, reason: "unauthorized" }, 401);
    }

    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return jsonResponse({ ok: false, reason: "bad_request" }, 400);
    }
    const body = asRecord(raw);
    if (!body) {
      return jsonResponse({ ok: false, reason: "bad_request" }, 400);
    }

    const parsedFiles = parseUploadFiles(body.files);
    if (!parsedFiles.ok) {
      return jsonResponse({ ok: false, reason: parsedFiles.reason }, 400);
    }
    const workspaceId = readString(body.workspaceId).trim();

    const minimaxKey = (Deno.env.get("MINIMAX_API_KEY") || "").trim();
    const openrouterKey = (Deno.env.get("OPENROUTER_API_KEY") || "").trim();
    if (!minimaxKey && !openrouterKey) {
      return jsonResponse(
        {
          ok: false,
          reason: "ai_not_configured",
          message: AI_NOT_CONFIGURED_MESSAGE,
        },
        503,
      );
    }

    let provider: "minimax" | "openrouter" | null = null;
    let data: ExtractedOnboardingData | null = null;
    let sawText = false;

    if (minimaxKey) {
      const text = await callMinimax(minimaxKey, parsedFiles.files);
      if (text) {
        sawText = true;
        const record = parseModelJson(text);
        if (record && looksLikeExtraction(record)) {
          provider = "minimax";
          data = sanitizeData(record);
        }
      }
    }

    if (!data && openrouterKey) {
      const text = await callOpenRouter(openrouterKey, parsedFiles.files);
      if (text) {
        sawText = true;
        const record = parseModelJson(text);
        if (record && looksLikeExtraction(record)) {
          provider = "openrouter";
          data = sanitizeData(record);
        }
      }
    }

    if (!data || !provider) {
      if (sawText) {
        return jsonResponse({ ok: false, reason: "invalid_ai_response" }, 502);
      }
      return jsonResponse({ ok: false, reason: "ai_failed" }, 502);
    }

    if (workspaceId && UUID_PATTERN.test(workspaceId)) {
      await insertAudit(
        config,
        userId,
        workspaceId,
        parsedFiles.files.map((file) => file.name),
        provider,
        data,
      );
    }

    return jsonResponse(
      {
        ok: true,
        provider,
        fileCount: parsedFiles.files.length,
        data: {
          clients: data.clients,
          products: data.products,
          invoices: data.invoices,
          companyProfile: data.companyProfile,
        },
      },
      200,
    );
  } catch (error) {
    console.error("parse-business-docs failed", safeMessage(error));
    return jsonResponse({ ok: false, reason: "server_error" }, 500);
  }
});

export {};
