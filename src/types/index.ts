import type { LucideIcon } from "lucide-react";

export type CampaignStatus = "Active" | "Planning" | "Completed" | "Draft";
export type Platform =
  | "Instagram"
  | "Facebook"
  | "Threads"
  | "YouTube"
  | "TikTok"
  | "Xiaohongshu";

export type KolTier = "Nano" | "Micro" | "Mid" | "Macro" | "Mega";
export type KolStatus = "active" | "prospect" | "blacklist";
export type KolSource = "fb_group" | "referral" | "inbound" | "event" | "other";

export interface KpiStat {
  title: string;
  value: string;
  change: string;
  isPositive: boolean;
  icon: LucideIcon;
  color: string;
  bg: string;
}

export interface PerformancePoint {
  name: string;
  reach: number;
  engagement: number;
  conversions: number;
}

export interface PlatformShare {
  name: Platform;
  value: number;
}

// === KOL CRM ===

export interface KolPostMetrics {
  reach?: number;
  views?: number;
  likes?: number;
  comments?: number;
  saves?: number;
  er?: number;
}

export interface KolPostRecord {
  id: string;
  campaignId: number;
  postUrl: string;
  platform: Platform;
  postDate: string;
  postType?: string; // e.g. "Reel", "TikTok", "Long-form video", "RED post"
  variantId?: string; // product variant that was promoted
  metrics?: KolPostMetrics;
}

/**
 * CRM rollup for a single KOL — how many campaigns they have worked on,
 * how much content is live, and their average engagement rate.
 */
export interface KolStats {
  campaigns: number; // distinct campaigns across the KOL's posts
  postsLive: number; // total posts recorded for the KOL
  avgER: number; // mean post ER, rounded to 1 decimal (0 when unknown)
  lastPostDate?: string; // ISO date of the most recent post
}

/**
 * Master CRM record — one row per creator, reused across campaigns.
 * Campaign-specific data lives on `Application` (see below).
 */
export interface Kol {
  id: number;
  name: string;
  handle: string; // primary platform handle, WITHOUT @, lowercase, no spaces
  platforms: Platform[]; // all platforms they are on
  primaryPlatform: Platform;
  followers: number; // numeric, not a display string
  er: number; // engagement rate as a number, e.g. 5.2 (means 5.2%)
  whatsapp: string;
  email: string;
  igHandle?: string;
  niches: string[];
  region: string;
  tier: KolTier;
  rateCard: string; // display string e.g. "$1,200"
  source: KolSource;
  status: KolStatus;
  rating: number; // 0-100 internal score
  tags: string[];
  notes?: string;
  dateAdded: string; // ISO
  lastContactedAt?: string; // ISO
  posts: KolPostRecord[]; // history across campaigns
  avatar: string;
  /** Where this creator gets paid. Optional — not every KOL is on the books yet. */
  payoutDetails?: PayoutDetails;
  /** The public profile the founder pasted or that quick-add derived. */
  profileUrl?: string;
  /** Default delivery address, reused to prefill the KOL magic link. */
  shippingAddress?: string;
  /** Free-form CRM lists, e.g. ["Retainer", "Paid KOL"]. */
  lists?: string[];
  /** When this record was last enriched. Reserved for Phase 2 cache-first sync. */
  lastSyncedAt?: string;
  /** Operational reliability counters the founder scores after each campaign. */
  reliability?: KolReliability;
}

/**
 * How reliably a creator delivered, as the founder scores it by hand.
 *
 * Purely operational: counts the founder enters after a campaign, with no
 * automatic scoring and no per-post productivity maths.
 */
export interface KolReliability {
  onTimeCount: number;
  lateCount: number;
  /** Average number of revision rounds asked for, e.g. 0.5. */
  avgRevisions: number;
}

/**
 * How money reaches an entity. `fps` covers FPS IDs and mobile numbers;
 * `bank_transfer` covers a bank account; `cheque` and `other` are manual.
 */
export type PayoutMethod = "fps" | "bank_transfer" | "cheque" | "other";

/**
 * The payout instruction held against an entity. For staff this doubles as
 * the recurring monthly payout definition.
 *
 * This is operational cashflow tracking only — it carries no statutory
 * payroll meaning. Statutory accounting lives in Xero and the CPA books.
 */
export interface PayoutDetails {
  method: PayoutMethod;
  accountName: string;
  accountRef: string; // FPS ID / phone / bank account number
  bankName?: string;
  monthlyBaseAmount?: number; // HKD recurring base payout for staff
  payoutDayOfMonth?: number; // e.g. 28
}

/**
 * The itemised breakdown behind a staff payout.
 *
 * Every figure here is a MANUAL operational value entered by the founder or
 * the CPA. Nothing here is computed from a statutory rule — there is no
 * contribution cap, no continuous-contract day count and no average-daily-wage
 * formula anywhere in this app. The statutory position is verified outside
 * LegionOne, in Xero and by the CPA.
 */
export interface StaffPayoutBreakdown {
  baseSalaryHkd: number;
  commissionHkd?: number;
  travelAllowanceHkd?: number;
  pettyCashHkd?: number;
  /** Employer's MPF contribution as recorded by the boss or the CPA. */
  mpfEmployerHkd?: number;
  /** Employee's MPF deduction as recorded by the boss or the CPA. */
  mpfEmployeeHkd?: number;
}

/**
 * The people profile behind a staff record.
 *
 * Role, tenure and benefits, kept as plain operational notes so a small HK
 * business can run its own people admin without a payroll engine.
 */
export interface StaffProfileDetails {
  roleTitle?: string;
  hireDate?: string; // ISO date e.g. "2024-06-01"
  jobDescription?: string;
  insurancePlan?: string; // e.g. "Group Life + Work Injury · AIA #GL-8821"
  medicalPlan?: string; // e.g. "Outpatient + Dental Tier A"
  appraisalSummary?: string;
  /** Reference-only note. Never shown unless the reader opens it. */
  aiRoleNote?: string;
}

/**
 * The unified CRM entity type. `kol` is projected from the existing
 * `Kol` records (read-only); the other three are stored entities.
 */
export type CrmEntityType = "kol" | "client" | "supplier" | "staff";

/** The five commercial stages a client moves through. */
export type ClientStage = "lead" | "quoted" | "active" | "dormant" | "lost";

/** One person on the buyer/supplier side, kept alongside the legacy single contact. */
export interface CrmContact {
  id: string;
  name: string;
  role?: string;
  whatsapp?: string;
  email?: string;
  isPrimary?: boolean;
}

/**
 * One row in the unified CRM depot. KOLs appear here as a read-only
 * projection of the `Kol` master record — never a second copy of it.
 */
export interface CrmEntity {
  id: string; // e.g. "ENT-CLI-001", "ENT-SUP-001", "ENT-STF-001"
  type: CrmEntityType;
  name: string;
  contactPerson?: string;
  whatsapp: string;
  email: string;
  status: "active" | "inactive";
  /** Client lifecycle stage. Absent on legacy rows means "active". */
  clientStage?: ClientStage;
  /** Every known contact; legacy single contact lives in contactPerson/whatsapp/email. */
  contacts?: CrmContact[];
  tags: string[];
  notes?: string;
  payoutDetails?: PayoutDetails;
  /**
   * The itemised operational breakdown behind a staff payout.
   *
   * Manual figures entered by the founder or the CPA — never computed from a
   * statutory rule. See `StaffPayoutBreakdown`.
   */
  staffPayoutBreakdown?: StaffPayoutBreakdown;
  /** The people profile behind a staff record — role, tenure and benefits. */
  staffProfile?: StaffProfileDetails;
  /** Supplier category (Packaging, Logistics, …) or client industry / vertical. */
  category?: string;
  /** External Google Drive / Excel / Sheet folder link for this counterparty. */
  folderUrl?: string;
  /**
   * Baseline from the founder's Excel before LegionOne invoices or bills:
   * historical revenue for a client, historical spend for a supplier.
   * Added to Total Revenue / Total Spend automatically.
   */
  historicalAmountHkd?: number;
  createdAt: string; // ISO
  updatedAt: string; // ISO
}

// === Document Staging Inbox & AI extraction ===

export type DocumentInboxType = "quotation" | "invoice" | "receipt";
export type DocumentInboxStatus = "pending" | "imported" | "dismissed";

/** One extracted document contact. Mirrors CrmContact without ids during parsing. */
export interface ExtractedContact {
  name: string;
  role?: string;
  whatsapp?: string;
  email?: string;
}

/** One extracted line on a quotation, invoice or receipt. */
export interface ExtractedLineItem {
  name: string;
  qty?: number;
  unitPriceHkd?: number;
  amountHkd?: number;
}

export interface ExtractedClient {
  name: string;
  contactPerson?: string;
  whatsapp?: string;
  email?: string;
  contacts?: ExtractedContact[];
  totalAmountHkd?: number;
  notes?: string;
}

export interface ExtractedProduct {
  sku?: string;
  name: string;
  unitPriceHkd: number;
  unitCostHkd?: number;
}

export interface ExtractedInvoice {
  referenceNo?: string;
  clientName: string;
  issueDate?: string;
  dueDate?: string;
  amountHkd: number;
  likelyStatus: "paid" | "open_ar";
  description: string;
  docType?: DocumentInboxType;
  sourceFileName?: string;
  lineItems?: ExtractedLineItem[];
}

export type BrandedDocKind = "quotation" | "invoice" | "receipt";

export type DocumentHeaderStyle = "split" | "centered" | "banner";

export type DocumentBlockType =
  | "header"
  | "bill_to"
  | "custom_fields"
  | "line_items"
  | "totals"
  | "bank_details"
  | "terms"
  | "signature"
  | "paid_stamp"
  | "custom_text";

export interface DocumentBlock {
  id: string;
  type: DocumentBlockType;
  label: string;
  visible: boolean;
  /** Used when type === "custom_text" (e.g. Remarks / Scope / Payment Note). */
  content?: string;
}

export interface DocumentCustomField {
  id: string;
  label: string;
  defaultValue: string;
}

export interface DocumentTypeTemplateConfig {
  /** Bilingual or EN title shown in header, e.g. "QUOTATION 報價單". */
  title: string;
  /** Default document reference prefix, e.g. "QM25-", "INV-", "REC-". */
  prefix: string;
  /** Optional subtitle/validity line. */
  noteLine?: string;
  /** Terms & Conditions content rendered by the "terms" block. */
  terms: string;
  /** Visual header style (can be auto-detected from old document). */
  headerStyle: DocumentHeaderStyle;
  /** Ordered drag-and-drop blocks driving both live preview and printed PDF. */
  blocks: DocumentBlock[];
  /** Custom metadata fields rendered by the "custom_fields" block. */
  customFields: DocumentCustomField[];
}

export interface WorkspaceDocumentProfile {
  companyName?: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  brNo?: string;
  accentColor?: string;
  /** Client-side canvas resized data URL (<= 60 KB). */
  logoDataUrl?: string;
  /** Client-side canvas resized company chop/stamp data URL (<= 60 KB). */
  chopDataUrl?: string;
  bankName?: string;
  accountName?: string;
  accountNumber?: string;
  fpsId?: string;
  templates: Record<BrandedDocKind, DocumentTypeTemplateConfig>;
}

export interface ExtractedCompanyProfile {
  brandName?: string;
  address?: string;
  phone?: string;
  email?: string;
  bankName?: string;
  accountName?: string;
  accountRef?: string;
  paymentTerms?: string;
  accentColor?: string;
  headerStyle?: DocumentHeaderStyle;
  terms?: string;
  detectedBlocks?: DocumentBlockType[];
  suggestedCustomFields?: { label: string; defaultValue?: string }[];
}

export interface ExtractedOnboardingData {
  clients: ExtractedClient[];
  products: ExtractedProduct[];
  invoices: ExtractedInvoice[];
  companyProfile?: ExtractedCompanyProfile;
}

/** One line on a client-facing branded A4 document (never carries cost). */
export interface BrandedDocumentLine {
  name: string;
  description?: string;
  quantity: number;
  unitPriceHkd: number;
  amountHkd?: number;
}

/** Data rendered by BrandedDocumentSheet for previews and printed A4 PDFs. */
export interface BrandedDocumentData {
  kind: BrandedDocKind;
  referenceNo: string;
  issueDate?: string;
  dueDate?: string;
  clientName: string;
  clientContact?: string;
  clientPhone?: string;
  clientEmail?: string;
  clientAddress?: string;
  lineItems: BrandedDocumentLine[];
  totalHkd: number;
  paid?: boolean;
  paidDate?: string;
  customValues: Record<string, string>;
}

export interface DocumentLineItem {
  name: string;
  qty?: number;
  unitPriceHkd?: number;
  amountHkd?: number;
}

export interface DocumentInboxPayload {
  referenceNo?: string;
  issueDate?: string;
  dueDate?: string;
  amountHkd: number;
  likelyStatus?: "paid" | "open_ar";
  description: string;
  clientName: string;
  clientAddress?: string;
  clientContacts: CrmContact[];
  lineItems: DocumentLineItem[];
  products?: { sku?: string; name: string; unitPriceHkd: number; unitCostHkd?: number }[];
  companyProfile?: ExtractedCompanyProfile;
  notes?: string;
}

export interface DocumentInboxItem {
  id: string;
  fileName: string;
  mimeType: string;
  provider: "minimax" | "openrouter" | "manual";
  docType: DocumentInboxType;
  status: DocumentInboxStatus;
  verified: boolean;
  imported: boolean;
  payload: DocumentInboxPayload;
  linkedClientId?: string;
  linkedRecordType?: DocumentInboxType;
  linkedRecordId?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Read-only display shape used by the legacy KOL directory list
 * (`topKols` in mockData). Kept so the overview / KOL database screens can
 * render formatted strings while the CRM moves to `Kol`.
 */
export interface KolSummary {
  id: number;
  name: string;
  handle: string;
  platform: Platform;
  followers: string;
  er: string;
  score: number;
  avatar: string;
  niche: string;
  region: string;
  averageFee: string;
}

// === Campaigns ===

export interface CampaignAudience {
  ageRange: string;
  genderSplit: string;
  interests: string[];
  region: string;
}

export interface CampaignVariant {
  id: string;
  label: string;
  sku?: string;
  stockByStore: Record<string, number>;
}

export interface CampaignDeliverable {
  platform: Platform;
  type: string;
  count: number;
  length?: string;
  notes?: string;
}

export interface CampaignQuestion {
  id: string;
  question: string;
  required: boolean;
}

export type CampaignFeeModel = "gift" | "flat" | "commission" | "flat_commission";

/** The four kinds of campaign Marketing & PR runs. */
export type MarketingCampaignType = "kol" | "pr" | "offline" | "media_buy";

/** Which department owns a campaign in the Boss Overview portfolio. */
export type CampaignDepartment = "Marketing" | "Sales";

export interface Campaign {
  id: number;
  slug: string;
  name: string;
  status: CampaignStatus;
  progress: number;
  kols: number;
  budget: string;
  endDate: string;
  platform: Platform;
  manager: string;
  region: string;
  // Public-page fields
  productName: string;
  productUrl: string;
  productImage: string;
  productDescription: string;
  campaignBrief: string;
  requirements: string[];
  deliverables: CampaignDeliverable[];
  // Targeting
  targetKolCount: number; // target number of KOLs to recruit
  maxApplications: number; // cap on incoming applications (inbox flood control)
  platforms: Platform[]; // multi-select. `platform` stays the primary
  kolTiers: KolTier[];
  audience: CampaignAudience;
  // Schedule
  applicationDeadline: string; // ISO date — when KOLs can no longer apply
  postStartDate: string; // ISO date — earliest content may go live
  postEndDate: string; // ISO date — latest content may go live
  // Product
  variants: CampaignVariant[];
  // Content requirements (structured)
  mandatoryTags: string[]; // e.g. ["#AGSSummer"]
  mandatoryMentions: string[]; // e.g. ["@fxcreations"]
  disclosureText: string; // HK ad labelling, e.g. "#廣告 Advertisement"
  // Money
  feeModel: CampaignFeeModel;
  feePerKol: number;
  commissionPct: number;
  totalBudget: number;
  /**
   * Whether the fee details are shown to KOLs on the public campaign page.
   *
   * A campaign with no cash involved should leave this off: showing "Gift"
   * makes a KOL wonder whether they can ask for money. Turn it on when there
   * is a real fee to advertise — commission, a flat fee, or a special gift.
   */
  feeDisplayEnabled: boolean;
  /** The wording shown to KOLs. Only used when feeDisplayEnabled is true. */
  feeDisplayText: string;
  // Promo code — configured by the campaign owner
  /**
   * The promo code pattern for this campaign. The owner sets it.
   *   "FX-{campaign}-{kol}"  -> a unique code per KOL, e.g. FX-AGS-042
   *   "FXSUMMER20"           -> one shared code for every KOL in the campaign
   *   ""                     -> no promo code for this campaign
   */
  promoCodeTemplate: string;
  /** What the code is worth, e.g. "15% off" or "$50 off". Shown to approved KOLs. */
  promoCodeValue: string;
  // Ops
  briefDocUrl?: string;
  storeIds: string[];
  campaignCode: string; // 2-4 uppercase chars used in promo codes, e.g. "AGS"
  language: string; // e.g. "en-HK"
  customQuestions: CampaignQuestion[];
  // Marketing & PR depth (M9) — optional so older records keep working.
  /** Campaign archetype; absent means "kol" for backward compatibility. */
  campaignType?: MarketingCampaignType;
  /** Money actually spent on this campaign, when known. */
  actualSpendHkd?: number;
  /** Revenue attributed to this campaign, when known. */
  revenueHkd?: number;
  /** Related files or Drive folder link. */
  filesUrl?: string;
  updatedAt: string; // ISO — last write, used by the sheet sync
}

/**
 * One row in the lightweight Ad Spend & ROAS tracker.
 *
 * A row with no parentId is top-level; a row with parentId is a sub-row
 * breakdown of that parent. When a parent has children, its displayed
 * spend/revenue are rolled up from them so numbers are never double-counted.
 */
export interface MarketingAdRow {
  id: string;
  parentId?: string;
  period: string; // e.g. "2026-12"
  channel: string; // e.g. "Meta Ads", "Google Search", "Print"
  label: string;
  spendHkd: number;
  revenueHkd: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * The sanitised, public view of a campaign — everything a KOL is allowed
 * to see on a share link.
 *
 * This is deliberately a SEPARATE type from `Campaign`: the internal
 * record carries the budget, the fee numbers, the manager and the
 * internal notes, and none of those may ever reach a public page. The
 * public page works with this type only, so the compiler itself keeps
 * the internal fields out of reach.
 */
export interface PublicCampaign {
  /** The campaign id as a string — numeric in local mode, a uuid remotely. */
  id: string;
  slug: string;
  name: string;
  /** Whether the campaign is open to applications. */
  status: CampaignStatus;
  productName: string;
  productUrl: string;
  productImage: string;
  productDescription: string;
  campaignBrief: string;
  requirements: string[];
  deliverables: CampaignDeliverable[];
  /**
   * Every platform taking part. The public page never sees the single
   * "primary" platform — that is an internal routing decision.
   */
  platforms: Platform[];
  variants: CampaignVariant[];
  mandatoryTags: string[];
  mandatoryMentions: string[];
  disclosureText: string;
  /** Whether the fee block is shown to KOLs at all. */
  feeDisplayEnabled: boolean;
  /** The wording shown to KOLs. Empty when the fee is not on display. */
  feeDisplayText: string;
  applicationDeadline: string;
  postStartDate: string;
  postEndDate: string;
  storeIds: string[];
  customQuestions: CampaignQuestion[];
  /**
   * The pickup region. Only known in local mode — the server never sends
   * it, so it is optional.
   */
  region?: string;
}
export interface ReportSummary {
  label: string;
  value: string;
  change: string;
  isPositive: boolean;
}

/**
 * The screens the sidebar can reach.
 *
 * One id per destination, including the CRM and campaign sub-sections — a
 * sub-section is a real screen with its own tailored layout, not a tab
 * inside another page.
 */
export type TabId =
  | "overview"
  | "inbox"
  | "crm-clients"
  | "crm-suppliers"
  | "crm-kols"
  | "crm-staff"
  | "campaigns-kol"
  | "campaigns-sales"
  | "campaigns-supplier"
  | "campaigns-hr"
  | "settlements"
  | "commerce"
  | "reports"
  | "settings";

export interface NavItem {
  id: TabId;
  name: string;
  icon: LucideIcon;
  /** The route this entry opens — not always `/${id}` any more. */
  path: string;
  /** A count, or a short label such as "Soon". */
  badge?: number | string;
  /** True when the screen exists but the feature is not built yet. */
  comingSoon?: boolean;
}

/**
 * A labelled group of navigation entries.
 *
 * The sidebar reads the 3+1 architecture — CRM, Commerce, Finance and the
 * system pages — as named groups rather than one flat list, so the operator
 * can see which pillar a screen belongs to before clicking it.
 */
export interface NavSection {
  id: string;
  label: string;
  itemIds: TabId[];
}

// === Applications / KOL-facing form ===

export interface Store {
  id: string;
  name: string;
  district: string;
  address: string;
  hours: string;
  phone: string;
}

export type ApplicationStatus =
  | "New"
  | "Reviewing"
  | "Approved"
  | "Product Ready"
  | "Picked Up"
  | "Brief Sent"
  | "Content Live"
  | "Completed"
  | "Rejected";

/**
 * Campaign-specific junction between a campaign and a CRM `Kol`.
 * All contact details live on the `Kol` record (via `kolId`).
 */
export interface Application {
  id: string; // "APP-20261023-4F2A"
  campaignId: number;
  kolId: number; // FK -> Kol.id
  status: ApplicationStatus;
  appliedAt: string; // ISO
  updatedAt: string; // ISO
  pickupStoreId: string; // -> Store.id
  variantId?: string; // product variant the KOL receives
  notes?: string; // KOL's note from the public form
  internalNotes?: string; // marketer-only note
  /** Answers to `Campaign.customQuestions`, keyed by question id. */
  customAnswers?: Record<string, string>; // question id -> answer
  // Workflow timestamps
  reviewedAt?: string;
  approvedAt?: string;
  rejectedAt?: string;
  rejectReason?: string;
  productReadyAt?: string;
  pickedUpAt?: string;
  briefSentAt?: string;
  contentLiveAt?: string;
  completedAt?: string;
  // Promo
  promoCode?: string;
  discountValue?: string; // e.g. "15%" or "$50 off" — undefined if attribution-only
  // Deliverable tracking
  postUrl?: string;
  postPlatform?: Platform;
  postDate?: string;
  postType?: string; // e.g. "Reel", "TikTok", "YouTube Long-form", "RED Post"
  postMetrics?: KolPostMetrics;
  paid?: boolean; // fee paid (if campaign has a fee model)
  /** The settlement raised against this application, if one exists. */
  settlementId?: string;
  /**
   * The magic-link token for this participant.
   *
   * Generated when the application is created or invited, and backfilled on
   * hydration for older records, so every participant has a working
   * `#/confirm/<token>` link.
   */
  confirmToken?: string;
  /** Whether this KOL was invited on a paid or a seeding basis. */
  outreachTier?: OutreachTier;
  /** How the KOL chose to receive the product. */
  fulfillmentMethod?: FulfillmentMethod;
  shippingRecipient?: string;
  shippingPhone?: string;
  shippingAddress?: string;
  /** ISO date the KOL prefers to collect, when picking a store. */
  pickupPreferredDate?: string;
  /** ISO timestamp the KOL submitted the magic-link confirmation. */
  confirmedAt?: string;
  /** ISO timestamp the KOL accepted the collaboration terms. */
  termsAcceptedAt?: string;
}

/** Paid outreach or a free seeding exchange. */
export type OutreachTier = "paid" | "seeding";

/** Courier delivery or collection from a store. */
export type FulfillmentMethod = "courier" | "store_pickup";

/**
 * What a KOL submits on their magic-link confirmation page.
 *
 * The page enforces the terms checkbox; this input carries the delivery
 * choice and whatever address the KOL filled in.
 */
export interface MagicConfirmInput {
  fulfillmentMethod: FulfillmentMethod;
  variantId?: string;
  shippingRecipient?: string;
  shippingPhone?: string;
  shippingAddress?: string;
  pickupStoreId?: string;
  pickupPreferredDate?: string;
}

// === Operational Settlements ===

/**
 * What kind of money movement a settlement records.
 *
 * `kol_payout` — money out to a creator.
 * `staff_payout` — money out to a staff member (recurring monthly payout).
 * `supplier_bill` — money out to a supplier.
 * `client_invoice` — money in from a client.
 * `general_expense` — everyday operating expense (rent, software, etc.).
 */
export type SettlementCategory =
  | "kol_payout"
  | "staff_payout"
  | "supplier_bill"
  | "client_invoice"
  | "general_expense";

/** Operational expense taxonomy for `general_expense` records. */
export type ExpenseCategory =
  | "rent"
  | "marketing"
  | "software"
  | "transport"
  | "utilities"
  | "professional_fees"
  | "office"
  | "other";

/**
 * Who or what a settlement belongs to.
 *
 * CRM entities stay `kol | client | supplier | staff`; `expense` is a
 * ledger-only counterparty for quick-logged operating expenses and never
 * enters the CRM directory.
 */
export type SettlementEntityType =
  | "kol"
  | "client"
  | "supplier"
  | "staff"
  | "expense";

/**
 * The settlement state machine:
 *
 *   draft -> approved -> locked -> synced_to_xero -> paid
 *
 * A record is editable only while it is a draft. Once locked, the amount,
 * the entity and the category are frozen — the ledger has been pushed to
 * Xero and the numbers must not move underneath it.
 */
export type SettlementStatus =
  | "draft"
  | "needs_info"
  | "approved"
  | "locked"
  | "synced_to_xero"
  | "paid";

/**
 * One operational money movement in the settlements ledger.
 *
 * This is a cashflow ledger for the founder — it is not a statutory
 * accounting record. Xero holds the books; this holds the running
 * position of what has been agreed, locked, pushed and paid.
 */
/**
 * Why a settlement went back to a colleague for more detail.
 *
 * `needs_info` is not a stage of the money — it is a question asked while
 * the money is still being agreed, so the record stays editable.
 */
export type ReviewQuestionReason =
  | "renegotiate_price"
  | "supporting_doc"
  | "other";

/**
 * A question the boss sent about a settlement, and who has to answer it.
 *
 * `resolvedAt` is stamped when the answer comes back, so the ledger keeps
 * a record of what was asked even after the record moves on.
 */
export interface SettlementReviewQuestion {
  assignee: string;
  reason: ReviewQuestionReason;
  note: string;
  askedAt: string; // ISO
  resolvedAt?: string; // ISO
}

/**
 * A dispute raised against an invoice.
 *
 * A disputed invoice is not chased: the money is in question, so the normal
 * WhatsApp reminder would be wrong.
 */
export interface SettlementDispute {
  isDisputed: boolean;
  reason: string;
  owner: string;
  flaggedAt: string; // ISO
  resolvedAt?: string; // ISO
}

/**
 * An AI warning that the payment terms have been breached.
 *
 * The assistant only ever detects and suggests — the fee itself is a draft
 * the boss has to approve, never a change to the original amount.
 */
export interface SettlementPenaltyRisk {
  detected: boolean;
  suggestedFeeHkd: number;
  summary: string;
}

/**
 * The document behind a settlement — the invoice, the contract or the brief.
 *
 * The boss reads this before approving, so it says what is being paid for
 * and under what terms.
 */
export interface SettlementDocumentPreview {
  refCode: string;
  title: string;
  lineSummary: string;
  terms?: string;
  externalUrl?: string;
}

export interface SettlementRecord {
  id: string; // e.g. "SET-20261210-A1B2"
  category: SettlementCategory;
  direction: "in" | "out"; // "in" for client_invoice, "out" for payouts/bills/expenses
  entityType: SettlementEntityType;
  entityId: string; // Kol.id as string OR CrmEntity.id
  entityName: string;
  referenceId?: string; // e.g. Application.id or "2026-12" for monthly staff payout
  description: string;
  amountHkd: number;
  currency: "HKD";
  dueDate?: string; // ISO date
  status: SettlementStatus;
  createdAt: string; // ISO
  approvedAt?: string;
  approvedBy?: string;
  lockedAt?: string;
  xeroRef?: string;
  paidAt?: string;
  notes?: string;
  /** The question asked of a colleague, while the record is still in flight. */
  reviewQuestion?: SettlementReviewQuestion;
  /** A dispute raised against this invoice — chasing is paused while it stands. */
  dispute?: SettlementDispute;
  /** The agreed payment terms, e.g. "Net 30 from invoice date". */
  paymentTerms?: string;
  /** An AI-detected penalty risk against the payment terms. */
  penaltyRisk?: SettlementPenaltyRisk;
  /** The invoice, contract or brief behind this record. */
  documentPreview?: SettlementDocumentPreview;
  /** The settlement this one counter-balances — a credit note points here. */
  creditNoteOf?: string;
  /** Founder tick-box: amount, reference and type have been checked. */
  verified?: boolean;
  /** True when the record was confirmed from the Document Staging Inbox. */
  importedFromInbox?: boolean;
  /** Operational expense sub-category for `general_expense` records. */
  expenseCategory?: ExpenseCategory;
  /** Receipt / expense date for `general_expense` records (ISO YYYY-MM-DD). */
  receiptDate?: string;
  /**
   * The itemised breakdown behind a staff payout, copied onto the settlement
   * when it is raised so the boss can see every line before approving it.
   */
  itemisedBreakdown?: StaffPayoutBreakdown;
}

// === Multi-tenant workspaces (Milestone 2) ===

/**
 * The role a signed-in user holds inside one workspace.
 *
 * `cpa_readonly` is deliberately read-only: the external accountant can
 * look at the ledger without being able to change a single row.
 */
export type WorkspaceRole = "owner" | "admin" | "member" | "cpa_readonly";

/** One workspace the signed-in user belongs to. */
export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
  /**
   * The brand shown to KOLs and used as the brand_name template variable.
   * Falls back to the workspace name when Step 0 has not set one.
   */
  brandName?: string;
  /** The pickup branches this workspace offers. Empty until Step 0 fills it. */
  stores?: Store[];
  /** Document Template Studio settings for this workspace. */
  documentProfile?: WorkspaceDocumentProfile;
}

/**
 * Step 0 settings a workspace owner edits in Settings.
 *
 * brandName is the wording templates use for the brand_name variable; stores
 * replaces the hardcoded demo branches for a real workspace.
 */
export interface WorkspaceSettings {
  brandName: string;
  stores: Store[];
}

// === Xero one-way sync (Milestone 3) ===

/**
 * The connection state the dashboard is allowed to know about.
 *
 * Tokens never appear here: they live only in the database, are reachable
 * only by the Edge Functions, and are never sent to a browser.
 */
export interface XeroConnectionStatus {
  connected: boolean;
  tenantName: string | null;
  connectedAt: string | null;
  /**
   * True when Xero is not usable yet — either the server-side secrets are
   * missing or no tenant has been linked. The UI says so plainly instead
   * of pretending a push went to Xero.
   */
  dryRun: boolean;
}

export type XeroSyncDirection = "push_to_xero" | "webhook_paid";

export type XeroSyncStatus = "success" | "error" | "dry_run";

/** One row of the server-side sync audit trail. */
export interface XeroSyncLogEntry {
  id: string;
  workspaceId: string;
  settlementId: string;
  direction: XeroSyncDirection;
  status: XeroSyncStatus;
  xeroInvoiceId?: string;
  errorMessage?: string;
  createdAt: string;
}

/** The outcome of pushing one settlement towards Xero. */
export interface XeroPushResult {
  ok: boolean;
  dryRun: boolean;
  /** The Xero invoice id, or the DRY-XERO reference in dry-run mode. */
  xeroRef?: string;
  /** A short reason when ok is false. Never contains a token. */
  error?: string;
}

// === Commerce pillar (Milestone 4) ===

/**
 * One sellable SKU.
 *
 * `stockByWarehouse` is keyed by warehouse id, so a product can sit in more
 * than one place and a sales order always says which stock it drew from.
 * A JSON object rather than a join table: the warehouse list is short, fixed
 * by the business, and always read as a whole.
 */
export interface CommerceProduct {
  id: string;
  sku: string;
  name: string;
  unitPriceHkd: number;
  unitCostHkd: number;
  stockByWarehouse: Record<string, number>;
  /** Total stock at or below this is "low" and wants reordering. */
  reorderThreshold: number;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
}

/**
 * One line on a quotation or sales order.
 *
 * The name, price and cost are copied onto the line at the time of sale.
 * A later price change must not rewrite history on an order already sent.
 */
export interface CommerceLineItem {
  sku: string;
  name: string;
  /** Optional free-text label for ad-hoc imported lines with no catalogue SKU. */
  label?: string;
  quantity: number;
  unitPriceHkd: number;
  unitCostHkd: number;
}

export type CommerceOrderType = "quotation" | "sales_order";

/**
 * The document lifecycle:
 *
 *   quotation: draft -> sent -> confirmed (becomes a sales order)
 *   sales order: draft -> confirmed (stock deducted) -> invoiced
 *
 * `invoiced` is terminal here: the money then lives in the settlements
 * ledger, which owns it from that point on.
 */
export type CommerceOrderStatus =
  | "draft"
  | "sent"
  | "confirmed"
  | "fulfilled"
  | "invoiced"
  | "cancelled";

export interface CommerceOrder {
  id: string; // "QTN-20261211-A1B2" or "SO-20261211-C3D4"
  orderType: CommerceOrderType;
  status: CommerceOrderStatus;
  clientEntityId: string;
  clientName: string;
  warehouseId: string;
  lineItems: CommerceLineItem[];
  totalHkd: number;
  costHkd: number;
  /** True once the stock for this order has been taken out of the warehouse. */
  stockDeducted: boolean;
  /** The settlement raised when the order was invoiced. */
  settlementId?: string;
  notes?: string;
  /** Document reference, e.g. QM25-016. */
  referenceNo?: string;
  /** Issue date from the document, YYYY-MM-DD. */
  issueDate?: string;
  /** Founder tick-box: amount, reference and type have been checked. */
  verified?: boolean;
  /** True when the quotation was confirmed from the Document Staging Inbox. */
  importedFromInbox?: boolean;
  createdAt: string;
  updatedAt: string;
}

// === Ultimate PA (the "+1" cross-pillar assistant) ===

export type UltimatePaDraftType =
  | "quotation_draft"
  | "overdue_reminder"
  | "reorder_po"
  | "boss_brief";

export type UltimatePaDraftStatus = "pending" | "approved" | "rejected";

/**
 * The draft's evidence, grouped by pillar.
 *
 * The drawer shows these as [CRM] / [Commerce] / [Finance] bullets so the
 * boss can see what the suggestion is based on before approving it.
 */
export interface UltimatePaFindings {
  crm: string[];
  commerce: string[];
  finance: string[];
}

export interface UltimatePaQuotationPayload {
  clientEntityId: string;
  clientName: string;
  warehouseId: string;
  lines: { sku: string; quantity: number }[];
  notes: string;
}

export interface UltimatePaOverduePayload {
  settlementId: string;
  entityName: string;
  message: string;
  whatsapp: string;
}

export interface UltimatePaReorderPayload {
  description: string;
  supplierEntityId: string;
  lines: { sku: string; quantity: number; unitCostHkd: number }[];
}

export interface UltimatePaBriefPayload {
  text: string;
}

interface UltimatePaDraftBase<TType extends UltimatePaDraftType, TPayload> {
  id: string;
  type: TType;
  title: string;
  summary: string;
  findings: UltimatePaFindings;
  payload: TPayload;
  rawInput: string;
  sourceChannel: string;
  status: UltimatePaDraftStatus;
  createdAt: string;
}

/**
 * A suggestion the AI produced and a human has not approved yet.
 *
 * The type and its payload are a discriminated union, so the Approve handler
 * cannot reach for a field that belongs to a different draft type.
 *
 * Nothing in this shape is authoritative: the draft is a proposal. Only the
 * Approve button turns it into an order or a settlement.
 */
export type UltimatePaDraft =
  | UltimatePaDraftBase<"quotation_draft", UltimatePaQuotationPayload>
  | UltimatePaDraftBase<"overdue_reminder", UltimatePaOverduePayload>
  | UltimatePaDraftBase<"reorder_po", UltimatePaReorderPayload>
  | UltimatePaDraftBase<"boss_brief", UltimatePaBriefPayload>;

// === Sales campaigns (cross-department selling) ===

/**
 * Where a client sits in a sales campaign.
 *
 * A pipeline rather than a checklist: each step is a decision the boss has
 * to make, so the stage is the only thing that changes when it is advanced.
 */
export type SalesCampaignStage =
  | "Target"
  | "Pitch Sent"
  | "Interested"
  | "Quoted"
  | "Confirmed";

/**
 * One client pulled into a sales campaign.
 *
 * The client's id is the CRM entity id, so pulling someone into a pool and
 * seeing them in the CRM are the same record, not two copies.
 */
export interface SalesPoolEntry {
  clientEntityId: string;
  clientName: string;
  stage: SalesCampaignStage;
  addedAt: string;
  notes?: string;
  /** Expected deal value while Quoted; actual revenue once Confirmed. */
  quotedAmountHkd?: number;
}

/**
 * A sales campaign — a pitch at a named product, aimed at a pool of CRM
 * clients.
 *
 * Distinct from a KOL `Campaign`: nothing here is about creators or
 * content, it is about winning a customer.
 */
export interface SalesCampaign {
  id: string;
  name: string;
  productFocus: string;
  /** Optional link to the pitch deck the team presents. */
  pitchDeckUrl?: string;
  owner: string;
  status: "Active" | "Planning" | "Completed";
  pool: SalesPoolEntry[];

  createdAt: string;
  updatedAt: string;
}

// === Messaging ===

export type MessageChannel = "whatsapp" | "messenger" | "email" | "copy";
export type MessageScope =
  | "sales_prepare"
  | "kol_invite_paid"
  | "kol_invite_seeding"
  | "kol_confirm_logistics"
  | "kol_approved"
  | "kol_pickup"
  | "kol_brief"
  | "kol_denied"
  | "kol_reminder";

export interface MessageTemplate {
  id: string;
  name: string;
  scope: MessageScope;
  channel: MessageChannel;
  body: string; // uses {{variable}} placeholders
  isDefault: boolean;
}

export interface MessageLogEntry {
  id: string;
  templateId: string;
  applicationId: string;
  recipient: string; // whatsapp number or email
  channel: MessageChannel;
  renderedBody: string;
  sentAt: string; // ISO
  sentBy: string;
}

// === Executive growth timeline (Milestone 5d) ===

/**
 * Which pair of series the executive growth timeline compares.
 */
export type GrowthTimelineMode = "revenue_vs_marketing" | "net_vs_outflow";

/**
 * One month on the executive growth timeline.
 *
 * A month the ledger holds no records for is filled with a deterministic
 * baseline, clearly flagged, so the chart always shows a trend rather than a
 * flat empty line. The baseline is a fixed ramp — never random.
 */
export interface BusinessGrowthMonth {
  /** "YYYY-MM" */
  month: string;
  /** "Dec 2026" */
  label: string;
  revenueInHkd: number;
  marketingSpendHkd: number;
  netCashflowHkd: number;
  totalOutflowHkd: number;
  /** Commerce orders raised in the month — the sales pipeline in flight. */
  commerceOrdersCount: number;
  /** Month-on-month change in revenue in. 0 when there is no prior month. */
  momGrowthPct: number;
  kolCampaignsRunning: number;
  salesCampaignsRunning: number;
  /** True when the month is a deterministic baseline rather than live data. */
  isBaseline: boolean;
}
