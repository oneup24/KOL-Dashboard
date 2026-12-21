import type {
  BrandedDocKind,
  DocumentBlock,
  DocumentBlockType,
  DocumentCustomField,
  DocumentHeaderStyle,
  DocumentTypeTemplateConfig,
  ExtractedCompanyProfile,
  WorkspaceDocumentProfile,
} from "@/types";

export const BRANDED_DOC_KINDS: BrandedDocKind[] = ["quotation", "invoice", "receipt"];

export const DOCUMENT_HEADER_STYLES: DocumentHeaderStyle[] = ["split", "centered", "banner"];

export const BUILTIN_BLOCK_TYPES: Exclude<DocumentBlockType, "custom_text">[] = [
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

export const DOCUMENT_BLOCK_LABELS: Record<DocumentBlockType, string> = {
  header: "Header & Title",
  bill_to: "Bill To / Client",
  custom_fields: "Custom Fields",
  line_items: "Line Items",
  totals: "Totals",
  bank_details: "Bank / FPS Details",
  terms: "Terms & Conditions",
  signature: "Signature & Chop",
  paid_stamp: "PAID Stamp",
  custom_text: "Custom Text",
};

export const DEFAULT_ACCENT_COLOR = "#0f172a";
export const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
export const MAX_DATA_URL_LENGTH = 60 * 1024;

const DEFAULT_BLOCKS: Record<
  BrandedDocKind,
  { type: Exclude<DocumentBlockType, "custom_text">; visible: boolean }[]
> = {
  quotation: [
    { type: "header", visible: true },
    { type: "bill_to", visible: true },
    { type: "custom_fields", visible: true },
    { type: "line_items", visible: true },
    { type: "totals", visible: true },
    { type: "terms", visible: true },
    { type: "signature", visible: true },
    { type: "bank_details", visible: false },
    { type: "paid_stamp", visible: false },
  ],
  invoice: [
    { type: "header", visible: true },
    { type: "bill_to", visible: true },
    { type: "custom_fields", visible: true },
    { type: "line_items", visible: true },
    { type: "totals", visible: true },
    { type: "bank_details", visible: true },
    { type: "terms", visible: true },
    { type: "signature", visible: false },
    { type: "paid_stamp", visible: false },
  ],
  receipt: [
    { type: "header", visible: true },
    { type: "bill_to", visible: true },
    { type: "custom_fields", visible: true },
    { type: "line_items", visible: true },
    { type: "totals", visible: true },
    { type: "paid_stamp", visible: true },
    { type: "terms", visible: true },
    { type: "bank_details", visible: false },
    { type: "signature", visible: false },
  ],
};

const DEFAULT_TEMPLATE_META: Record<
  BrandedDocKind,
  { title: string; prefix: string; noteLine: string; terms: string }
> = {
  quotation: {
    title: "QUOTATION 報價單",
    prefix: "QM25-",
    noteLine: "Valid for 30 days unless otherwise stated.",
    terms:
      "1. All prices are quoted in HKD.\n2. Payment terms: 50% deposit upon confirmation, balance before delivery.\n3. This quotation is valid for 30 days from the issue date.",
  },
  invoice: {
    title: "INVOICE 發票",
    prefix: "INV-",
    noteLine: "Please quote the invoice number on your payment.",
    terms:
      "1. Payment is due within 30 days from the invoice date unless otherwise agreed.\n2. Please settle by bank transfer or FPS and include the invoice number as reference.",
  },
  receipt: {
    title: "RECEIPT 收據",
    prefix: "REC-",
    noteLine: "Thank you for your payment.",
    terms:
      "This receipt confirms payment received for the items described above. Please keep it for your records.",
  },
};

/** Unique-enough id for a custom text block or custom field. */
export const newDocumentId = (prefix: string): string =>
  prefix +
  "-" +
  Date.now().toString(36) +
  "-" +
  Math.random().toString(36).slice(2, 8);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const textValue = (value: unknown, maxLength: number): string =>
  typeof value === "string" ? value.trim().slice(0, maxLength) : "";

const optionalText = (value: unknown, maxLength: number): string | undefined => {
  const text = textValue(value, maxLength);
  return text.length > 0 ? text : undefined;
};

const preserveLines = (value: unknown, maxLength: number): string =>
  typeof value === "string" ? value.replace(/\r\n/g, "\n").slice(0, maxLength) : "";

export const isDocumentHeaderStyle = (value: unknown): value is DocumentHeaderStyle =>
  value === "split" || value === "centered" || value === "banner";

export const isDocumentBlockType = (value: unknown): value is DocumentBlockType =>
  typeof value === "string" && value in DOCUMENT_BLOCK_LABELS;

const isBuiltinBlockType = (
  value: unknown,
): value is Exclude<DocumentBlockType, "custom_text"> =>
  typeof value === "string" &&
  (BUILTIN_BLOCK_TYPES as string[]).includes(value);

const normalizeDataUrl = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  if (value.length > MAX_DATA_URL_LENGTH) return undefined;
  if (!/^data:image\/(png|jpeg|webp);base64,/i.test(value)) return undefined;
  return value;
};

const defaultBlocksFor = (kind: BrandedDocKind): DocumentBlock[] =>
  DEFAULT_BLOCKS[kind].map((entry) => ({
    id: kind + "-" + entry.type,
    type: entry.type,
    label: DOCUMENT_BLOCK_LABELS[entry.type],
    visible: entry.visible,
  }));

const defaultTemplateFor = (kind: BrandedDocKind): DocumentTypeTemplateConfig => {
  const meta = DEFAULT_TEMPLATE_META[kind];
  return {
    title: meta.title,
    prefix: meta.prefix,
    noteLine: meta.noteLine,
    terms: meta.terms,
    headerStyle: "split",
    blocks: defaultBlocksFor(kind),
    customFields: [],
  };
};

export const defaultDocumentProfile = (brandName?: string): WorkspaceDocumentProfile => ({
  companyName: brandName?.trim() ?? "",
  accentColor: DEFAULT_ACCENT_COLOR,
  templates: {
    quotation: defaultTemplateFor("quotation"),
    invoice: defaultTemplateFor("invoice"),
    receipt: defaultTemplateFor("receipt"),
  },
});

const normalizeBlocks = (raw: unknown, kind: BrandedDocKind): DocumentBlock[] => {
  const defaults = defaultBlocksFor(kind);
  if (!Array.isArray(raw)) return defaults;
  const result: DocumentBlock[] = [];
  const seenBuiltin = new Set<DocumentBlockType>();
  const seenIds = new Set<string>();

  for (const entry of raw) {
    const row = asRecord(entry);
    if (!row) continue;
    if (!isDocumentBlockType(row.type)) continue;
    const type = row.type;
    if (type !== "custom_text") {
      if (seenBuiltin.has(type)) continue;
      seenBuiltin.add(type);
    }
    const rawId = textValue(row.id, 80);
    let id = rawId || kind + "-" + type + "-" + String(result.length + 1);
    let suffix = 1;
    while (seenIds.has(id)) {
      id = (rawId || kind + "-" + type) + "-" + String(suffix);
      suffix += 1;
    }
    seenIds.add(id);

    const defaultLabel = DOCUMENT_BLOCK_LABELS[type];
    const label = textValue(row.label, 80) || defaultLabel;
    const block: DocumentBlock = {
      id,
      type,
      label,
      visible: row.visible !== false,
    };
    if (type === "custom_text") {
      block.content = preserveLines(row.content, 3000);
    }
    result.push(block);
  }

  if (result.length === 0) return defaults;

  for (const fallback of defaults) {
    if (seenBuiltin.has(fallback.type)) continue;
    seenBuiltin.add(fallback.type);
    let id = fallback.id;
    let suffix = 1;
    while (seenIds.has(id)) {
      id = fallback.id + "-" + String(suffix);
      suffix += 1;
    }
    seenIds.add(id);
    result.push({ ...fallback, id, visible: false });
  }
  return result;
};

const normalizeCustomFields = (raw: unknown): DocumentCustomField[] => {
  if (!Array.isArray(raw)) return [];
  const fields: DocumentCustomField[] = [];
  const seenIds = new Set<string>();
  const seenLabels = new Set<string>();
  for (const entry of raw) {
    if (fields.length >= 30) break;
    const row = asRecord(entry);
    if (!row) continue;
    const label = textValue(row.label, 80);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seenLabels.has(key)) continue;
    seenLabels.add(key);
    let id = textValue(row.id, 80) || newDocumentId("field");
    while (seenIds.has(id)) id = newDocumentId("field");
    seenIds.add(id);
    fields.push({
      id,
      label,
      defaultValue: textValue(row.defaultValue, 200),
    });
  }
  return fields;
};

const normalizeTemplate = (raw: unknown, kind: BrandedDocKind): DocumentTypeTemplateConfig => {
  const fallback = defaultTemplateFor(kind);
  const row = asRecord(raw);
  if (!row) return fallback;

  const title = textValue(row.title, 120) || fallback.title;
  const prefix =
    typeof row.prefix === "string" ? row.prefix.trim().slice(0, 20) : fallback.prefix;
  const noteLine = optionalText(row.noteLine, 240);
  const terms =
    typeof row.terms === "string"
      ? preserveLines(row.terms, 3000)
      : fallback.terms;
  const headerStyle = isDocumentHeaderStyle(row.headerStyle)
    ? row.headerStyle
    : fallback.headerStyle;
  const template: DocumentTypeTemplateConfig = {
    title,
    prefix,
    terms,
    headerStyle,
    blocks: normalizeBlocks(row.blocks, kind),
    customFields: normalizeCustomFields(row.customFields),
  };
  if (noteLine) template.noteLine = noteLine;
  return template;
};

/**
 * Normalizes any persisted workspace document profile into a complete, safe
 * shape. Unknown/partial JSON from older workspaces falls back to defaults.
 */
export const normalizeDocumentProfile = (
  raw: unknown,
  brandName?: string,
): WorkspaceDocumentProfile => {
  const base = defaultDocumentProfile(brandName);
  const row = asRecord(raw);
  if (!row) return base;

  const templatesRow = asRecord(row.templates);
  const accentRaw = typeof row.accentColor === "string" ? row.accentColor.trim() : "";
  const companyNameRaw =
    typeof row.companyName === "string"
      ? row.companyName.trim().slice(0, 160)
      : base.companyName;

  const profile: WorkspaceDocumentProfile = {
    companyName: companyNameRaw,
    accentColor: HEX_COLOR_PATTERN.test(accentRaw) ? accentRaw : base.accentColor,
    templates: {
      quotation: normalizeTemplate(templatesRow?.quotation, "quotation"),
      invoice: normalizeTemplate(templatesRow?.invoice, "invoice"),
      receipt: normalizeTemplate(templatesRow?.receipt, "receipt"),
    },
  };

  const address = optionalText(row.address, 400);
  if (address) profile.address = address;
  const phone = optionalText(row.phone, 40);
  if (phone) profile.phone = phone;
  const email = optionalText(row.email, 120);
  if (email) profile.email = email;
  const website = optionalText(row.website, 200);
  if (website) profile.website = website;
  const brNo = optionalText(row.brNo, 60);
  if (brNo) profile.brNo = brNo;
  const logoDataUrl = normalizeDataUrl(row.logoDataUrl);
  if (logoDataUrl) profile.logoDataUrl = logoDataUrl;
  const chopDataUrl = normalizeDataUrl(row.chopDataUrl);
  if (chopDataUrl) profile.chopDataUrl = chopDataUrl;
  const bankName = optionalText(row.bankName, 120);
  if (bankName) profile.bankName = bankName;
  const accountName = optionalText(row.accountName, 120);
  if (accountName) profile.accountName = accountName;
  const accountNumber = optionalText(row.accountNumber, 80);
  if (accountNumber) profile.accountNumber = accountNumber;
  const fpsId = optionalText(row.fpsId, 80);
  if (fpsId) profile.fpsId = fpsId;

  return profile;
};

/**
 * Applies fields detected by AI from one old document onto the current
 * workspace profile for the active document kind.
 */
export const applyDetectedTemplate = (
  current: WorkspaceDocumentProfile,
  kind: BrandedDocKind,
  detected: ExtractedCompanyProfile,
): WorkspaceDocumentProfile => {
  const base = normalizeDocumentProfile(current);
  const next: WorkspaceDocumentProfile = {
    ...base,
    templates: { ...base.templates },
  };

  const brand = optionalText(detected.brandName, 160);
  if (brand) next.companyName = brand;
  const address = optionalText(detected.address, 400);
  if (address) next.address = address;
  const phone = optionalText(detected.phone, 40);
  if (phone) next.phone = phone;
  const email = optionalText(detected.email, 120);
  if (email) next.email = email;
  const bankName = optionalText(detected.bankName, 120);
  if (bankName) next.bankName = bankName;
  const accountName = optionalText(detected.accountName, 120);
  if (accountName) next.accountName = accountName;
  const accountRef = optionalText(detected.accountRef, 80);
  if (accountRef) {
    if (/fps|轉數快/i.test(accountRef)) {
      next.fpsId = accountRef.replace(/^.*?[:：]\s*/, "").slice(0, 80);
    } else {
      next.accountNumber = accountRef;
    }
  }
  const accent = optionalText(detected.accentColor, 20);
  if (accent && HEX_COLOR_PATTERN.test(accent)) next.accentColor = accent;

  const template: DocumentTypeTemplateConfig = {
    ...base.templates[kind],
    blocks: base.templates[kind].blocks.map((block) => ({ ...block })),
    customFields: base.templates[kind].customFields.map((field) => ({ ...field })),
  };

  if (isDocumentHeaderStyle(detected.headerStyle)) {
    template.headerStyle = detected.headerStyle;
  }
  if (typeof detected.terms === "string" && detected.terms.trim().length > 0) {
    template.terms = preserveLines(detected.terms.trim(), 3000);
  }

  if (Array.isArray(detected.detectedBlocks)) {
    const orderedTypes: Exclude<DocumentBlockType, "custom_text">[] = [];
    for (const item of detected.detectedBlocks) {
      if (isBuiltinBlockType(item) && !orderedTypes.includes(item)) {
        orderedTypes.push(item);
      }
    }
    if (orderedTypes.length > 0) {
      const customTexts = template.blocks.filter((block) => block.type === "custom_text");
      const byType = new Map<DocumentBlockType, DocumentBlock>();
      for (const block of template.blocks) {
        if (block.type !== "custom_text" && !byType.has(block.type)) {
          byType.set(block.type, block);
        }
      }
      const fallbackBlocks = defaultBlocksFor(kind);
      const reordered: DocumentBlock[] = [];
      for (const type of orderedTypes) {
        const existing = byType.get(type);
        if (existing) {
          reordered.push({ ...existing, visible: true });
          byType.delete(type);
        } else {
          const fallback = fallbackBlocks.find((block) => block.type === type);
          if (fallback) reordered.push({ ...fallback, visible: true });
        }
      }
      for (const fallback of fallbackBlocks) {
        const remaining = byType.get(fallback.type);
        if (remaining) {
          reordered.push({ ...remaining, visible: false });
          byType.delete(fallback.type);
        } else if (!reordered.some((block) => block.type === fallback.type)) {
          const usedId = reordered.some((block) => block.id === fallback.id);
          reordered.push({
            ...fallback,
            id: usedId ? newDocumentId("block") : fallback.id,
            visible: false,
          });
        }
      }
      for (const custom of customTexts) reordered.push(custom);
      template.blocks = reordered;
    }
  }

  if (Array.isArray(detected.suggestedCustomFields)) {
    const merged = template.customFields;
    const seen = new Set(merged.map((field) => field.label.trim().toLowerCase()));
    for (const raw of detected.suggestedCustomFields) {
      if (merged.length >= 30) break;
      const label = optionalText(raw.label, 80);
      if (!label) continue;
      const key = label.toLowerCase();
      const defaultValue = optionalText(raw.defaultValue, 200) ?? "";
      if (seen.has(key)) {
        const index = merged.findIndex(
          (field) => field.label.trim().toLowerCase() === key,
        );
        if (index >= 0 && !merged[index].defaultValue && defaultValue) {
          merged[index] = { ...merged[index], defaultValue };
        }
        continue;
      }
      seen.add(key);
      let id = newDocumentId("field");
      while (merged.some((field) => field.id === id)) id = newDocumentId("field");
      merged.push({ id, label, defaultValue });
    }
    template.customFields = merged;
  }

  next.templates = { ...next.templates, [kind]: template };
  return next;
};
