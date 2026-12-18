/**
 * Zero-dependency tabular import helpers.
 *
 * Everything the Smart Import dialog needs to turn an Excel / Google Sheets
 * copy-paste or a .csv/.tsv upload into rows and map its columns onto the
 * CRM fields. No SheetJS, no XLSX parser — a proper RFC-4180 state machine
 * for CSV plus a tab-delimited fast path for spreadsheet paste.
 *
 * Pure functions only: no React, no window at module scope.
 */

export type ImportKind = "client" | "supplier" | "staff" | "kol";

/** One target field the user can map a source column onto. */
export interface ImportFieldSpec {
  key: string;
  label: string;
  required?: boolean;
  /** A money / boss metric column — powers Boss Overview and rankings. */
  bossMetric?: boolean;
  aliases: string[];
  helper?: string;
}

/** Headers plus sample rows for a downloadable demo sheet. */
export interface DemoSheet {
  headers: string[];
  rows: string[][];
}

const ALIASES = {
  name: [
    "name",
    "client name",
    "company",
    "company name",
    "supplier",
    "supplier name",
    "staff name",
    "kol name",
    "名稱",
    "客戶名稱",
    "公司名稱",
    "供應商",
    "員工姓名",
    "姓名",
  ],
  contactPerson: ["contact", "contact person", "聯絡人", "負責人"],
  whatsapp: ["whatsapp", "phone", "tel", "mobile", "電話", "手機", "聯絡電話"],
  email: ["email", "e-mail", "mail", "電郵", "郵箱"],
  category: ["category", "industry", "type", "類別", "分類", "行業"],
  historicalAmountHkd: [
    "revenue",
    "total revenue",
    "sales",
    "turnover",
    "spend",
    "total spend",
    "cost",
    "historical",
    "營業額",
    "收入",
    "總收入",
    "營收",
    "支出",
    "採購額",
  ],
  folderUrl: ["folder", "folder url", "link", "sheet", "drive", "連結", "資料夾"],
  monthlyBaseAmount: ["salary", "base salary", "monthly", "payout", "月薪", "底薪", "薪金"],
  payoutDayOfMonth: ["payday", "payout day", "發薪日", "出糧日"],
  roleTitle: ["role", "title", "position", "職位"],
  handle: ["handle", "ig", "instagram", "url", "link", "profile", "帳號", "連結"],
  profileUrl: ["profile url", "url", "link", "profile", "instagram", "連結", "網址"],
  followers: ["followers", "fans", "subs", "粉絲數", "追蹤人數"],
  rateCard: ["rate", "rate card", "fee", "price", "報價", "收費"],
  lists: ["list", "lists", "group", "名單", "分組"],
  tags: ["tags", "tag", "標籤"],
  notes: ["notes", "remark", "remarks", "備註"],
} as const;

/** The target fields for one import kind, in mapping order. */
export const fieldSpecsFor = (kind: ImportKind): ImportFieldSpec[] => {
  if (kind === "client") {
    return [
      { key: "name", label: "Client Name", required: true, aliases: [...ALIASES.name] },
      { key: "contactPerson", label: "Contact Person", aliases: [...ALIASES.contactPerson] },
      { key: "whatsapp", label: "WhatsApp / Phone", aliases: [...ALIASES.whatsapp] },
      { key: "email", label: "Email", aliases: [...ALIASES.email] },
      { key: "category", label: "Industry / Category", aliases: [...ALIASES.category] },
      {
        key: "historicalAmountHkd",
        label: "Total Revenue (HKD)",
        bossMetric: true,
        aliases: [...ALIASES.historicalAmountHkd],
        helper: "Baseline revenue from Excel; added to Total Revenue automatically.",
      },
      { key: "folderUrl", label: "Folder / Sheet URL", aliases: [...ALIASES.folderUrl] },
      { key: "tags", label: "Tags", aliases: [...ALIASES.tags], helper: "Comma separated." },
      { key: "notes", label: "Notes", aliases: [...ALIASES.notes] },
    ];
  }

  if (kind === "supplier") {
    return [
      { key: "name", label: "Supplier Name", required: true, aliases: [...ALIASES.name] },
      { key: "category", label: "Category", aliases: [...ALIASES.category] },
      { key: "contactPerson", label: "Contact Person", aliases: [...ALIASES.contactPerson] },
      { key: "whatsapp", label: "WhatsApp / Phone", aliases: [...ALIASES.whatsapp] },
      { key: "email", label: "Email", aliases: [...ALIASES.email] },
      {
        key: "historicalAmountHkd",
        label: "Total Spend (HKD)",
        bossMetric: true,
        aliases: [...ALIASES.historicalAmountHkd],
        helper: "Baseline spend from Excel; added to Total Spend automatically.",
      },
      { key: "folderUrl", label: "Folder / Sheet URL", aliases: [...ALIASES.folderUrl] },
      { key: "tags", label: "Tags", aliases: [...ALIASES.tags], helper: "Comma separated." },
      { key: "notes", label: "Notes", aliases: [...ALIASES.notes] },
    ];
  }

  if (kind === "staff") {
    return [
      { key: "name", label: "Staff Name", required: true, aliases: [...ALIASES.name] },
      { key: "roleTitle", label: "Role / Title", aliases: [...ALIASES.roleTitle] },
      { key: "whatsapp", label: "WhatsApp / Phone", aliases: [...ALIASES.whatsapp] },
      { key: "email", label: "Email", aliases: [...ALIASES.email] },
      {
        key: "monthlyBaseAmount",
        label: "Monthly Base Salary (HKD)",
        bossMetric: true,
        aliases: [...ALIASES.monthlyBaseAmount],
        helper: "Operational payout only — no MPF / 418 calculation.",
      },
      {
        key: "payoutDayOfMonth",
        label: "Payout Day (1–31)",
        aliases: [...ALIASES.payoutDayOfMonth],
      },
      { key: "tags", label: "Tags", aliases: [...ALIASES.tags], helper: "Comma separated." },
      { key: "notes", label: "Notes", aliases: [...ALIASES.notes] },
    ];
  }

  return [
    { key: "name", label: "KOL Name", required: true, aliases: [...ALIASES.name] },
    {
      key: "handle",
      label: "Handle / Instagram",
      required: true,
      aliases: [...ALIASES.handle],
      helper: "A handle or a full profile link both work.",
    },
    { key: "profileUrl", label: "Profile URL", aliases: [...ALIASES.profileUrl] },
    { key: "whatsapp", label: "WhatsApp / Phone", aliases: [...ALIASES.whatsapp] },
    { key: "email", label: "Email", aliases: [...ALIASES.email] },
    { key: "followers", label: "Followers", aliases: [...ALIASES.followers] },
    { key: "rateCard", label: "Rate Card", aliases: [...ALIASES.rateCard] },
    { key: "lists", label: "Lists", aliases: [...ALIASES.lists], helper: "Comma separated." },
    { key: "tags", label: "Tags", aliases: [...ALIASES.tags], helper: "Comma separated." },
    { key: "notes", label: "Notes", aliases: [...ALIASES.notes] },
  ];
};

/** A clean demo sheet tailored to each import kind. */
export const demoSheetFor = (kind: ImportKind): DemoSheet => {
  if (kind === "client") {
    return {
      headers: [
        "Client Name",
        "Contact Person",
        "WhatsApp",
        "Email",
        "Industry",
        "Total Revenue",
        "Folder URL",
        "Tags",
        "Notes",
      ],
      rows: [
        [
          "Harbour Goods Trading Ltd",
          "Priscilla Wong",
          "+852 9123 4567",
          "priscilla@harbourgoods.hk",
          "F&B",
          "180000",
          "https://drive.google.com/drive/folders/example-client-folder",
          "Wholesale, Retail",
          "Baseline from the 2026 Excel sheet",
        ],
        [
          "Golden Peak Beauty Co.",
          "Ken Ho",
          "+852 9876 5432",
          "ken@goldenpeak.hk",
          "Beauty",
          "95000",
          "",
          "Beauty, Brand",
          "Introduced by referral",
        ],
        [
          "Kowloon Trading House",
          "Maggie Chan",
          "+852 6111 2233",
          "maggie@kowloontrading.hk",
          "Trading",
          "42000",
          "",
          "Wholesale",
          "",
        ],
      ],
    };
  }

  if (kind === "supplier") {
    return {
      headers: [
        "Supplier Name",
        "Category",
        "Contact Person",
        "WhatsApp",
        "Email",
        "Total Spend",
        "Folder URL",
        "Tags",
        "Notes",
      ],
      rows: [
        [
          "Pinnacle Packaging Ltd",
          "Packaging",
          "Ken Ho",
          "+852 6111 2233",
          "ken@pinnaclepack.hk",
          "96000",
          "https://drive.google.com/drive/folders/example-supplier-folder",
          "Packaging",
          "Kraft boxes and mailers, 14-day lead time",
        ],
        [
          "Islandwide Logistics Services",
          "Logistics",
          "Maggie Chan",
          "+852 6222 3344",
          "maggie@islandwidelog.hk",
          "42000",
          "",
          "Logistics",
          "Picks up KOL samples from the store",
        ],
        [
          "Southside Print Works",
          "Raw Materials",
          "Leo Fung",
          "+852 6333 4455",
          "leo@southsideprint.hk",
          "31000",
          "",
          "Print, Labels",
          "Labels and inserts",
        ],
      ],
    };
  }

  if (kind === "staff") {
    return {
      headers: [
        "Staff Name",
        "Role",
        "WhatsApp",
        "Email",
        "Monthly Salary",
        "Payday",
        "Tags",
        "Notes",
      ],
      rows: [
        [
          "Chloe Ng",
          "Campaign Manager",
          "+852 6333 4455",
          "chloe@legionone.hk",
          "24000",
          "28",
          "Operations",
          "Runs the KOL roster and briefs",
        ],
        [
          "Marco Leung",
          "Content Producer",
          "+852 6444 5566",
          "marco@legionone.hk",
          "18000",
          "28",
          "Content",
          "Edits KOL video content",
        ],
        [
          "Ava Tsang",
          "Account Executive",
          "+852 6555 6677",
          "ava@legionone.hk",
          "21500",
          "28",
          "Sales",
          "Client follow-ups",
        ],
      ],
    };
  }

  return {
    headers: [
      "KOL Name",
      "Instagram Handle",
      "Profile URL",
      "WhatsApp",
      "Email",
      "Followers",
      "Rate Card",
      "Lists",
      "Tags",
      "Notes",
    ],
    rows: [
      [
        "Natalie Pang",
        "nataliepang720",
        "https://www.instagram.com/nataliepang720/",
        "+852 9111 2222",
        "natalie@example.hk",
        "12500",
        "$1,200",
        "Paid KOL",
        "Beauty",
        "Reel + Story set",
      ],
      [
        "Kelvin Chan",
        "kelvin.eats.hk",
        "https://www.instagram.com/kelvin.eats.hk/",
        "+852 9222 3333",
        "kelvin@example.hk",
        "8400",
        "$800",
        "Seeding KOC",
        "F&B",
        "",
      ],
      [
        "Mimi Lau",
        "mimilau.style",
        "https://www.instagram.com/mimilau.style/",
        "+852 9333 4444",
        "mimi@example.hk",
        "23000",
        "$2,500",
        "Retainer",
        "Fashion",
        "Monthly retainer",
      ],
    ],
  };
};

// === Parsing ===

/** Splits one delimited sheet with an RFC-4180 state machine. */
const parseDelimited = (text: string, delimiter: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let index = 0;

  while (index < text.length) {
    const ch = text[index];

    if (inQuotes) {
      if (ch === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += ch;
      index += 1;
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      index += 1;
      continue;
    }

    if (ch === delimiter) {
      row.push(field);
      field = "";
      index += 1;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
      index += 1;
      continue;
    }

    field += ch;
    index += 1;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
};

/**
 * Parses pasted or uploaded tabular text into headers and rows.
 *
 * - strips a UTF-8 BOM (Excel "CSV UTF-8" writes one),
 * - picks TSV when the first non-empty line uses tabs (Excel / Google Sheets
 *   copy-paste) and there is no quoted-comma structure, otherwise CSV,
 * - drops leading and trailing blank lines.
 */
export const parseTabularText = (
  raw: string,
): { headers: string[]; rows: string[][] } => {
  const text = raw.replace(/^\uFEFF/, "");
  if (!text.trim()) return { headers: [], rows: [] };

  const firstLine =
    text.split(/\r\n|\n|\r/).find((line) => line.trim().length > 0) ?? "";
  const hasQuotedComma = /"[^"]*,[^"]*"/.test(firstLine);
  const delimiter = firstLine.includes("\t") && !hasQuotedComma ? "\t" : ",";

  const parsed = parseDelimited(text, delimiter).filter((row) =>
    row.some((cell) => cell.trim().length > 0),
  );
  if (parsed.length === 0) return { headers: [], rows: [] };

  const headers = parsed[0].map((cell) => cell.trim());
  while (headers.length > 1 && headers[headers.length - 1] === "") {
    headers.pop();
  }
  const width = headers.length;
  const rows = parsed.slice(1).map((row) => {
    const cells = row.slice(0, width).map((cell) => cell.trim());
    while (cells.length < width) cells.push("");
    return cells;
  });

  return { headers, rows };
};

/** Quotes one CSV cell when it needs quoting. */
const escapeCsvField = (value: string): string =>
  /[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;

/**
 * Builds a downloadable CSV with a UTF-8 BOM so HK Traditional Chinese opens
 * cleanly in Excel, with CRLF line endings.
 */
export const buildDemoCsv = (headers: string[], sampleRows: string[][]): string => {
  const lines = [headers, ...sampleRows].map((row) =>
    row.map((cell) => escapeCsvField(cell)).join(","),
  );
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
};

// === Column matching ===

/** Lowercase, and strip spaces, underscores and punctuation for comparison. */
const normalizeHeader = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]/g, "");

/**
 * Matches source headers to target fields.
 *
 * Returns a map of field key -> source column index, with -1 for "not
 * matched". Exact normalized matches win first, then a partial match so a
 * header such as "Total Revenue (HKD)" still finds "total revenue". Each
 * source column is matched at most once.
 */
export const autoMatchColumns = (
  sourceHeaders: string[],
  fields: ImportFieldSpec[],
): Record<string, number> => {
  const normalized = sourceHeaders.map(normalizeHeader);
  const used = new Set<number>();
  const mapping: Record<string, number> = {};

  for (const field of fields) {
    const aliases = field.aliases
      .map((alias) => normalizeHeader(alias))
      .filter((alias) => alias.length > 0);
    let match = -1;

    for (const alias of aliases) {
      const index = normalized.findIndex((header, i) => !used.has(i) && header === alias);
      if (index >= 0) {
        match = index;
        break;
      }
    }

    if (match < 0) {
      for (const alias of aliases) {
        if (alias.length < 3) continue;
        const index = normalized.findIndex(
          (header, i) => !used.has(i) && header.includes(alias),
        );
        if (index >= 0) {
          match = index;
          break;
        }
      }
    }

    mapping[field.key] = match;
    if (match >= 0) used.add(match);
  }

  return mapping;
};

/** Parses a money / follower cell: "HK$12,000" -> 12000, "12.5k" -> 12500. */
export const parseImportNumber = (raw: string): number | undefined => {
  const cleaned = raw
    .trim()
    .replace(/[,\s]/g, "")
    .replace(/^(?:hk\$|\$|￥|¥)/i, "");
  if (!cleaned) return undefined;

  const suffixMatch = /^(-?\d+(?:\.\d+)?)([km])$/i.exec(cleaned);
  if (suffixMatch) {
    const base = Number(suffixMatch[1]);
    if (!Number.isFinite(base)) return undefined;
    return suffixMatch[2].toLowerCase() === "k" ? base * 1000 : base * 1000000;
  }

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : undefined;
};

/** Splits a comma / semicolon / 、 separated cell into a trimmed list. */
export const splitImportList = (raw: string): string[] =>
  raw
    .split(/[,，;；、]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
