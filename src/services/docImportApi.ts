import { isSupabaseConfigured, supabase, supabaseUrl } from "@/lib/supabase";
import type {
  DocumentBlockType,
  DocumentHeaderStyle,
  DocumentInboxType,
  ExtractedClient,
  ExtractedCompanyProfile,
  ExtractedContact,
  ExtractedInvoice,
  ExtractedLineItem,
  ExtractedOnboardingData,
  ExtractedProduct,
} from "@/types";

export type {
  ExtractedClient,
  ExtractedCompanyProfile,
  ExtractedContact,
  ExtractedInvoice,
  ExtractedLineItem,
  ExtractedOnboardingData,
  ExtractedProduct,
};

/**
 * Typed client for the parse-business-docs Edge Function.
 *
 * Raw PDFs and photos travel from the browser straight to the Supabase Edge
 * Function (which owns MiniMax / OpenRouter secrets) and are parsed in memory
 * only. Nothing here writes a file or its bytes to storage.
 */

export const MAX_DROP_IN_FILES = 10;
export const MAX_DROP_IN_BYTES = 5 * 1024 * 1024;
export const ALLOWED_DOC_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedDocMimeType = (typeof ALLOWED_DOC_MIME_TYPES)[number];

export interface ParseBusinessDocsResult {
  ok: boolean;
  provider?: "minimax" | "openrouter";
  fileCount?: number;
  data?: ExtractedOnboardingData;
  reason?: string;
  error?: string;
}

const PARSE_TIMEOUT_MS = 65000;

const AI_NOT_CONFIGURED_MESSAGE =
  "Configure MINIMAX_API_KEY (or OPENROUTER_API_KEY) in Supabase Edge Function Secrets to enable AI document parsing.";

const EXTENSION_MIME: Record<string, AllowedDocMimeType> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const asNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(/,/g, ""));
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

const DOC_TYPES: DocumentInboxType[] = ["quotation", "invoice", "receipt"];

const asDocType = (value: unknown): DocumentInboxType | undefined =>
  typeof value === "string" && (DOC_TYPES as string[]).includes(value)
    ? (value as DocumentInboxType)
    : undefined;

const normalizeContacts = (raw: unknown): ExtractedContact[] => {
  if (!Array.isArray(raw)) return [];
  const contacts: ExtractedContact[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (contacts.length >= 20) break;
    const row = asRecord(entry);
    if (!row) continue;
    const name = asString(row.name);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const contact: ExtractedContact = { name };
    const role = asString(row.role);
    if (role) contact.role = role;
    const whatsapp = asString(row.whatsapp);
    if (whatsapp) contact.whatsapp = whatsapp;
    const email = asString(row.email);
    if (email) contact.email = email;
    contacts.push(contact);
  }
  return contacts;
};

const HEADER_STYLE_VALUES: DocumentHeaderStyle[] = ["split", "centered", "banner"];
const DETECTED_BLOCK_VALUES: DocumentBlockType[] = [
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

const normalizeDetectedBlocks = (raw: unknown): DocumentBlockType[] | undefined => {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const blocks: DocumentBlockType[] = [];
  for (const entry of raw) {
    if (blocks.length >= 12) break;
    if (typeof entry !== "string") continue;
    const value = entry.trim().toLowerCase();
    if (!(DETECTED_BLOCK_VALUES as string[]).includes(value)) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    blocks.push(value as DocumentBlockType);
  }
  return blocks.length > 0 ? blocks : undefined;
};

const normalizeSuggestedFields = (
  raw: unknown,
): { label: string; defaultValue?: string }[] | undefined => {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const fields: { label: string; defaultValue?: string }[] = [];
  for (const entry of raw) {
    if (fields.length >= 12) break;
    const row = asRecord(entry);
    if (!row) continue;
    const label = asString(row.label)?.slice(0, 80);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const field: { label: string; defaultValue?: string } = { label };
    const defaultValue = asString(row.defaultValue)?.slice(0, 200);
    if (defaultValue) field.defaultValue = defaultValue;
    fields.push(field);
  }
  return fields.length > 0 ? fields : undefined;
};

const normalizeLineItems = (raw: unknown): ExtractedLineItem[] => {
  if (!Array.isArray(raw)) return [];
  const items: ExtractedLineItem[] = [];
  for (const entry of raw) {
    if (items.length >= 50) break;
    const row = asRecord(entry);
    if (!row) continue;
    const name = asString(row.name);
    if (!name) continue;
    const item: ExtractedLineItem = { name };
    const qty = asNumber(row.qty);
    if (qty !== undefined && qty >= 0) item.qty = Math.round(qty * 100) / 100;
    const unitPrice = asNumber(row.unitPriceHkd);
    if (unitPrice !== undefined && unitPrice >= 0) item.unitPriceHkd = roundMoney(unitPrice);
    const amount = asNumber(row.amountHkd);
    if (amount !== undefined && amount >= 0) item.amountHkd = roundMoney(amount);
    items.push(item);
  }
  return items;
};

/** Resolves a document MIME type, falling back to the extension when the browser reports none. */
export const resolveDocMimeType = (file: File): AllowedDocMimeType | null => {
  const reported = file.type.trim().toLowerCase();
  if ((ALLOWED_DOC_MIME_TYPES as readonly string[]).includes(reported)) {
    return reported as AllowedDocMimeType;
  }
  if (reported === "") {
    const name = file.name.toLowerCase();
    const dot = name.lastIndexOf(".");
    if (dot >= 0) {
      const mapped = EXTENSION_MIME[name.slice(dot + 1)];
      if (mapped) return mapped;
    }
  }
  return null;
};

/** Validates a batch before any encoding or upload. Returns a user-facing message or null. */
export const validateBusinessDocFiles = (files: File[]): string | null => {
  if (files.length === 0) return "Add at least one PDF or photo to continue.";
  if (files.length > MAX_DROP_IN_FILES) {
    return "You can import up to " + MAX_DROP_IN_FILES + " documents at a time.";
  }
  for (const file of files) {
    if (!resolveDocMimeType(file)) {
      return "\"" + file.name + "\" is not a PDF, JPG, PNG or WebP file.";
    }
    if (file.size <= 0) return "\"" + file.name + "\" is empty.";
    if (file.size > MAX_DROP_IN_BYTES) {
      return "\"" + file.name + "\" is larger than 5 MB.";
    }
  }
  return null;
};

const messageForReason = (reason: string): string => {
  switch (reason) {
    case "not_configured":
      return "Connect Supabase to enable AI document parsing.";
    case "unauthorized":
      return "Please sign in again to parse business documents.";
    case "bad_request":
      return "The upload was not valid — please add the files again.";
    case "too_many_files":
      return "You can import up to 10 documents at a time.";
    case "unsupported_file_type":
      return "Only PDF, JPG, PNG and WebP files can be read.";
    case "file_too_large":
      return "Each document must be 5 MB or smaller.";
    case "empty_file":
      return "One of the documents is empty — remove it and try again.";
    case "ai_not_configured":
      return AI_NOT_CONFIGURED_MESSAGE;
    case "ai_failed":
      return "The AI reader could not respond right now. Please try again in a moment.";
    case "invalid_ai_response":
      return "The AI reader returned an unreadable result. Please try again or split the files.";
    case "server_misconfigured":
      return "Document parsing is not configured on the server yet.";
    case "method_not_allowed":
      return "Document parsing is unavailable right now.";
    case "server_error":
      return "The document parser hit an unexpected error. Please try again.";
    case "timeout":
      return "Reading took too long and timed out. Try fewer or smaller documents.";
    case "network":
      return "Could not reach the document parser. Check your connection and try again.";
    default:
      return "Could not read the documents right now. Please try again.";
  }
};

const encodeFileBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read " + file.name + "."));
    reader.readAsDataURL(file);
  });

const normalizeData = (raw: unknown): ExtractedOnboardingData => {
  const record = asRecord(raw);
  const clients: ExtractedClient[] = [];
  const products: ExtractedProduct[] = [];
  const invoices: ExtractedInvoice[] = [];

  if (record) {
    if (Array.isArray(record.clients)) {
      for (const entry of record.clients) {
        const row = asRecord(entry);
        if (!row) continue;
        const name = asString(row.name);
        if (!name) continue;
        const client: ExtractedClient = { name };
        const contactPerson = asString(row.contactPerson);
        if (contactPerson) client.contactPerson = contactPerson;
        const whatsapp = asString(row.whatsapp);
        if (whatsapp) client.whatsapp = whatsapp;
        const email = asString(row.email);
        if (email) client.email = email;
        const contacts = normalizeContacts(row.contacts);
        if (contacts.length > 0) {
          client.contacts = contacts;
          if (!client.contactPerson && contacts[0].name) client.contactPerson = contacts[0].name;
          if (!client.whatsapp && contacts[0].whatsapp) client.whatsapp = contacts[0].whatsapp;
          if (!client.email && contacts[0].email) client.email = contacts[0].email;
        }
        const total = asNumber(row.totalAmountHkd);
        if (total !== undefined && total >= 0) client.totalAmountHkd = roundMoney(total);
        const notes = asString(row.notes);
        if (notes) client.notes = notes;
        clients.push(client);
      }
    }

    if (Array.isArray(record.products)) {
      for (const entry of record.products) {
        const row = asRecord(entry);
        if (!row) continue;
        const name = asString(row.name);
        if (!name) continue;
        const price = asNumber(row.unitPriceHkd);
        const product: ExtractedProduct = {
          name,
          unitPriceHkd: price !== undefined && price >= 0 ? roundMoney(price) : 0,
        };
        const sku = asString(row.sku);
        if (sku) product.sku = sku.toUpperCase();
        const cost = asNumber(row.unitCostHkd);
        if (cost !== undefined && cost >= 0) product.unitCostHkd = roundMoney(cost);
        products.push(product);
      }
    }

    if (Array.isArray(record.invoices)) {
      for (const entry of record.invoices) {
        const row = asRecord(entry);
        if (!row) continue;
        const clientName = asString(row.clientName);
        if (!clientName) continue;
        const referenceNo = asString(row.referenceNo);
        const description =
          asString(row.description) ??
          (referenceNo ? "Invoice " + referenceNo : "Imported invoice");
        const amount = asNumber(row.amountHkd);
        const invoice: ExtractedInvoice = {
          clientName,
          description,
          amountHkd: amount !== undefined && amount >= 0 ? roundMoney(amount) : 0,
          likelyStatus: row.likelyStatus === "paid" ? "paid" : "open_ar",
        };
        if (referenceNo) invoice.referenceNo = referenceNo;
        const issueDate = asString(row.issueDate);
        if (issueDate) invoice.issueDate = issueDate;
        const dueDate = asString(row.dueDate);
        if (dueDate) invoice.dueDate = dueDate;
        const docType = asDocType(row.docType);
        if (docType) invoice.docType = docType;
        const sourceFileName = asString(row.sourceFileName);
        if (sourceFileName) invoice.sourceFileName = sourceFileName;
        const lineItems = normalizeLineItems(row.lineItems);
        if (lineItems.length > 0) invoice.lineItems = lineItems;
        invoices.push(invoice);
      }
    }
  }

  let companyProfile: ExtractedCompanyProfile | undefined;
  const profileRow = record ? asRecord(record.companyProfile) : null;
  if (profileRow) {
    const profile: ExtractedCompanyProfile = {};
    type StringProfileKey =
      | "brandName"
      | "address"
      | "phone"
      | "email"
      | "bankName"
      | "accountName"
      | "accountRef"
      | "paymentTerms";
    const keys: StringProfileKey[] = [
      "brandName",
      "address",
      "phone",
      "email",
      "bankName",
      "accountName",
      "accountRef",
      "paymentTerms",
    ];
    for (const key of keys) {
      const value = asString(profileRow[key]);
      if (value) profile[key] = value;
    }
    const accent = asString(profileRow.accentColor);
    if (accent && /^#[0-9a-fA-F]{6}$/.test(accent)) profile.accentColor = accent;
    const headerStyle = asString(profileRow.headerStyle)?.toLowerCase() ?? "";
    if ((HEADER_STYLE_VALUES as string[]).includes(headerStyle)) {
      profile.headerStyle = headerStyle as DocumentHeaderStyle;
    }
    if (typeof profileRow.terms === "string") {
      const terms = profileRow.terms.replace(/\r\n/g, "\n").trim();
      if (terms) profile.terms = terms.slice(0, 3000);
    }
    const detectedBlocks = normalizeDetectedBlocks(profileRow.detectedBlocks);
    if (detectedBlocks) profile.detectedBlocks = detectedBlocks;
    const suggestedFields = normalizeSuggestedFields(profileRow.suggestedCustomFields);
    if (suggestedFields) profile.suggestedCustomFields = suggestedFields;
    if (Object.keys(profile).length > 0) companyProfile = profile;
  }

  const data: ExtractedOnboardingData = { clients, products, invoices };
  if (companyProfile) data.companyProfile = companyProfile;
  return data;
};

/**
 * Sends up to 10 PDF / image documents to the Edge Function for extraction.
 * Raw file objects are only read in memory and encoded for this one request.
 */
export const parseBusinessDocs = async (
  files: File[],
  workspaceId?: string | null,
): Promise<ParseBusinessDocsResult> => {
  if (!isSupabaseConfigured || !supabase) {
    return {
      ok: false,
      reason: "not_configured",
      error: "Connect Supabase to enable AI document parsing.",
    };
  }

  const validationError = validateBusinessDocFiles(files);
  if (validationError) {
    return { ok: false, reason: "bad_request", error: validationError };
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token ?? "";
    if (!token) {
      return {
        ok: false,
        reason: "unauthorized",
        error: messageForReason("unauthorized"),
      };
    }

    const payloadFiles: { name: string; mimeType: AllowedDocMimeType; base64: string }[] = [];
    for (const file of files) {
      const mimeType = resolveDocMimeType(file);
      if (!mimeType) {
        return {
          ok: false,
          reason: "unsupported_file_type",
          error: "\"" + file.name + "\" is not a PDF, JPG, PNG or WebP file.",
        };
      }
      let base64 = "";
      try {
        base64 = await encodeFileBase64(file);
      } catch {
        return {
          ok: false,
          reason: "bad_request",
          error: "Could not read \"" + file.name + "\".",
        };
      }
      if (!base64) {
        return {
          ok: false,
          reason: "empty_file",
          error: messageForReason("empty_file"),
        };
      }
      payloadFiles.push({ name: file.name, mimeType, base64 });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PARSE_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(supabaseUrl + "/functions/v1/parse-business-docs", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          workspaceId: workspaceId?.trim() || undefined,
          files: payloadFiles,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    let rawBody: unknown = null;
    try {
      rawBody = await response.json();
    } catch {
      rawBody = null;
    }
    const record = asRecord(rawBody);

    if (!response.ok || !record || record.ok !== true) {
      const reason = asString(record?.reason) ?? asString(record?.error) ?? "";
      const serverMessage = asString(record?.message);
      let error = "Could not read the documents right now. Please try again.";
      if (reason === "ai_not_configured" && serverMessage) {
        error = serverMessage;
      } else if (reason) {
        error = messageForReason(reason);
      } else if (response.status === 401) {
        error = messageForReason("unauthorized");
      }
      return { ok: false, reason: reason || "unknown", error };
    }

    const provider =
      record.provider === "minimax" || record.provider === "openrouter"
        ? record.provider
        : undefined;
    const fileCount =
      typeof record.fileCount === "number" && Number.isFinite(record.fileCount)
        ? Math.max(0, Math.floor(record.fileCount))
        : files.length;
    return {
      ok: true,
      provider,
      fileCount,
      data: normalizeData(record.data),
    };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    const reason = aborted ? "timeout" : "network";
    return { ok: false, reason, error: messageForReason(reason) };
  }
};
