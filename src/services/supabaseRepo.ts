
import { supabase, type SupabaseClient } from "@/lib/supabase";
import type {
  Application,
  ApplicationStatus,
  Campaign,
  CommerceLineItem,
  CommerceOrder,
  CommerceProduct,
  CampaignStatus,
  CrmContact,
  CrmEntity,
  CrmEntityType,
  ClientStage,
  DocumentInboxItem,
  DocumentInboxPayload,
  DocumentInboxStatus,
  DocumentInboxType,
  FulfillmentMethod,
  Kol,
  KolPostRecord,
  KolReliability,
  KolSource,
  OutreachTier,
  KolStatus,
  KolTier,
  MarketingAdRow,
  PayoutDetails,
  Platform,
  SalesCampaign,
  SalesCampaignStage,
  SalesPoolEntry,
  SettlementEntityType,
  SettlementRecord,
} from "@/types";

/**
 * The Postgres side of the dashboard.
 *
 * HOW THE IDS WORK
 * ----------------
 * The database keys every row with a uuid, but the dashboard's domain
 * model has been around longer than the database and uses human codes
 * ("ENT-CLI-001") and numbers (a KOL id, a campaign id).
 *
 * Rather than rewriting that model, each row carries a `legacy_id`
 * column holding the old numeric id, and the human codes stay in
 * `code`. The uuids are used for the foreign keys between tables, and
 * `legacy_id` is what the dashboard reads and writes. Both are stable:
 * a promo code embeds a KOL id, so that number must never move.
 *
 * The `payload` jsonb column on campaigns and applications holds the
 * full domain record, so a field without a dedicated column still
 * survives a round trip.
 */

// === Row shapes ===

interface CrmEntityRow {
  id: string;
  workspace_id: string;
  code: string;
  legacy_id: number | null;
  type: string;
  name: string;
  contact_person: string | null;
  whatsapp: string;
  email: string;
  status: string;
  client_stage: string | null;
  contacts: CrmContact[] | null;
  tags: string[] | null;
  notes: string | null;
  payout_details: PayoutDetails | null;
  category: string | null;
  folder_url: string | null;
  historical_amount_hkd: number | string | null;
  created_at: string;
  updated_at: string;
}

interface KolProfileRow {
  entity_id: string;
  workspace_id: string;
  handle: string;
  primary_platform: string;
  platforms: string[] | null;
  followers: number;
  er: number | null;
  tier: string;
  rate_card: string;
  source: string;
  rating: number;
  niches: string[] | null;
  region: string;
  avatar: string;
  last_contacted_at: string | null;
  posts: KolPostRecord[] | null;
  profile_url: string | null;
  shipping_address: string | null;
  lists: string[] | null;
  last_synced_at: string | null;
  reliability: KolReliability | null;
}

interface CampaignRow {
  id: string;
  workspace_id: string;
  slug: string;
  name: string;
  status: string;
  payload: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

interface ApplicationRow {
  id: string;
  workspace_id: string;
  campaign_id: string;
  kol_entity_id: string;
  status: string;
  payload: Record<string, unknown> | null;
  settlement_id: string | null;
  applied_at: string;
  updated_at: string;
  confirm_token: string | null;
  outreach_tier: string | null;
  fulfillment_method: string | null;
  shipping_recipient: string | null;
  shipping_phone: string | null;
  shipping_address: string | null;
  pickup_preferred_date: string | null;
  confirmed_at: string | null;
  terms_accepted_at: string | null;
}

interface CommerceProductRow {
  id: string;
  workspace_id: string;
  sku: string;
  name: string;
  unit_price_hkd: number | string;
  unit_cost_hkd: number | string;
  stock_by_warehouse: Record<string, number> | null;
  reorder_threshold: number;
  status: string;
  created_at: string;
  updated_at: string;
}

interface CommerceOrderRow {
  id: string;
  workspace_id: string;
  order_type: string;
  status: string;
  client_entity_id: string;
  client_name: string;
  warehouse_id: string;
  line_items: CommerceLineItem[] | null;
  total_hkd: number | string;
  cost_hkd: number | string;
  stock_deducted: boolean;
  settlement_id: string | null;
  notes: string | null;
  reference_no: string | null;
  issue_date: string | null;
  verified: boolean | null;
  imported_from_inbox: boolean | null;
  created_at: string;
  updated_at: string;
}

interface SalesCampaignRow {
  id: string;
  workspace_id: string;
  name: string;
  product_focus: string;
  pitch_deck_url: string | null;
  owner: string;
  status: string;
  pool: unknown;
  created_at: string;
  updated_at: string;
}

interface MarketingAdRowDb {
  id: string;
  workspace_id: string;
  parent_id: string | null;
  period: string;
  channel: string;
  label: string;
  spend_hkd: number | string;
  revenue_hkd: number | string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface SettlementRow {
  id: string;
  workspace_id: string;
  category: string;
  direction: string;
  entity_type: string;
  entity_id: string;
  entity_name: string;
  reference_id: string | null;
  description: string;
  amount_hkd: number | string;
  currency: string;
  due_date: string | null;
  status: string;
  approved_at: string | null;
  approved_by: string | null;
  locked_at: string | null;
  xero_ref: string | null;
  paid_at: string | null;
  notes: string | null;
  verified: boolean | null;
  imported_from_inbox: boolean | null;
  expense_category: string | null;
  receipt_date: string | null;
  created_at: string;
  updated_at: string;
}

interface DocumentInboxRow {
  id: string;
  workspace_id: string;
  file_name: string;
  mime_type: string;
  provider: string;
  doc_type: string;
  status: string;
  verified: boolean;
  imported: boolean;
  extracted_payload: DocumentInboxPayload | null;
  linked_client_id: string | null;
  linked_record_type: string | null;
  linked_record_id: string | null;
  created_at: string;
  updated_at: string;
}

// === Small helpers ===

const asRows = <T,>(data: unknown): T[] =>
  Array.isArray(data) ? (data as T[]) : [];

/**
 * Writes are queued per workspace.
 *
 * Creating a KOL and then an application against it is two writes, and the
 * second one looks the KOL up by its legacy id. Running them at the same
 * time would let the lookup happen before the insert was committed, so
 * every write waits for the one before it. The chain is kept per
 * workspace, so two workspaces never block each other.
 */
const writeQueues = new Map<string, Promise<unknown>>();

const enqueue = <T,>(workspaceId: string, task: () => Promise<T>): Promise<T> => {
  const previous = writeQueues.get(workspaceId) ?? Promise.resolve();
  const next = previous.then(task, task);
  writeQueues.set(
    workspaceId,
    next.catch(() => undefined),
  );
  return next;
};

const requireClient = (): SupabaseClient => {
  if (!supabase) {
    throw new Error("Supabase is not configured — the dashboard is in local mode.");
  }
  return supabase;
};

/** A readable message for a PostgREST failure. */
const describe = (error: { message: string } | null, fallback: string): string =>
  error ? error.message : fallback;

/**
 * The human code for a KOL row. Both this module and the server-side
 * `public-apply` function derive it the same way, so the two never
 * create two rows for the same creator.
 */
export const kolEntityCode = (handle: string): string =>
  "KOL-" +
  handle
    .trim()
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/\s+/g, "")
    .replace(/[^a-z0-9]/g, "-");

const kolStatusFromDb = (status: string): KolStatus =>
  status === "blacklist" ? "blacklist" : status === "prospect" ? "prospect" : "active";

// === Row -> domain ===

const CLIENT_STAGES: ClientStage[] = ["lead", "quoted", "active", "dormant", "lost"];

const isClientStage = (value: unknown): value is ClientStage =>
  typeof value === "string" && (CLIENT_STAGES as string[]).includes(value);

const entityFromRow = (row: CrmEntityRow): CrmEntity => ({
  id: row.code,
  type: row.type as CrmEntityType,
  name: row.name,
  contactPerson: row.contact_person ?? undefined,
  whatsapp: row.whatsapp ?? "",
  email: row.email ?? "",
  status: row.status === "active" ? "active" : "inactive",
  clientStage: isClientStage(row.client_stage) ? row.client_stage : "active",
  contacts: Array.isArray(row.contacts) ? row.contacts : [],
  tags: row.tags ?? [],
  notes: row.notes ?? undefined,
  payoutDetails: row.payout_details ?? undefined,
  category: row.category ?? undefined,
  folderUrl: row.folder_url ?? undefined,
  historicalAmountHkd:
    row.historical_amount_hkd === null || row.historical_amount_hkd === undefined
      ? undefined
      : Number(row.historical_amount_hkd),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const kolFromRows = (profile: KolProfileRow, entity: CrmEntityRow | undefined): Kol => ({
  id: entity?.legacy_id ?? 0,
  name: entity?.name ?? profile.handle,
  handle: profile.handle,
  platforms: (profile.platforms?.length ? profile.platforms : [profile.primary_platform]) as Platform[],
  primaryPlatform: profile.primary_platform as Platform,
  followers: profile.followers ?? 0,
  er: Number(profile.er ?? 0),
  whatsapp: entity?.whatsapp ?? "",
  email: entity?.email ?? "",
  niches: profile.niches ?? [],
  region: profile.region ?? "HK",
  tier: (profile.tier ?? "Micro") as KolTier,
  rateCard: profile.rate_card ?? "HK$0",
  source: (profile.source ?? "other") as KolSource,
  status: kolStatusFromDb(entity?.status ?? "active"),
  rating: profile.rating ?? 0,
  tags: entity?.tags ?? [],
  notes: entity?.notes ?? undefined,
  dateAdded: entity?.created_at ?? new Date().toISOString(),
  lastContactedAt: profile.last_contacted_at ?? undefined,
  posts: profile.posts ?? [],
  avatar: profile.avatar ?? "",
  payoutDetails: entity?.payout_details ?? undefined,
  profileUrl: profile.profile_url ?? undefined,
  shippingAddress: profile.shipping_address ?? undefined,
  lists: profile.lists ?? [],
  lastSyncedAt: profile.last_synced_at ?? undefined,
  reliability: profile.reliability ?? undefined,
});

const campaignFromRow = (row: CampaignRow): Campaign => {
  const payload = (row.payload ?? {}) as Partial<Campaign>;
  return {
    ...(payload as Campaign),
    id: typeof payload.id === "number" ? payload.id : 0,
    slug: row.slug,
    name: row.name,
    status: row.status as CampaignStatus,
    updatedAt: row.updated_at,
  };
};

const applicationFromRow = (row: ApplicationRow): Application => {
  const payload = (row.payload ?? {}) as Partial<Application>;
  return {
    ...(payload as Application),
    id: row.id,
    status: row.status as ApplicationStatus,
    /*
     * The dedicated columns are what the public magic link reads, so they win
     * over the payload copy. A row written before these columns existed still
     * hydrates from the payload alone.
     */
    confirmToken: row.confirm_token ?? payload.confirmToken,
    outreachTier: (row.outreach_tier as OutreachTier | null) ?? payload.outreachTier,
    fulfillmentMethod:
      (row.fulfillment_method as FulfillmentMethod | null) ?? payload.fulfillmentMethod,
    shippingRecipient: row.shipping_recipient ?? payload.shippingRecipient,
    shippingPhone: row.shipping_phone ?? payload.shippingPhone,
    shippingAddress: row.shipping_address ?? payload.shippingAddress,
    pickupPreferredDate: row.pickup_preferred_date ?? payload.pickupPreferredDate,
    confirmedAt: row.confirmed_at ?? payload.confirmedAt,
    termsAcceptedAt: row.terms_accepted_at ?? payload.termsAcceptedAt,
    settlementId: row.settlement_id ?? payload.settlementId,
    appliedAt: row.applied_at,
    updatedAt: row.updated_at,
  };
};

const productFromRow = (row: CommerceProductRow): CommerceProduct => ({
  id: row.id,
  sku: row.sku,
  name: row.name,
  unitPriceHkd: Number(row.unit_price_hkd ?? 0),
  unitCostHkd: Number(row.unit_cost_hkd ?? 0),
  stockByWarehouse: row.stock_by_warehouse ?? {},
  reorderThreshold: row.reorder_threshold ?? 0,
  status: row.status === "archived" ? "archived" : "active",
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const orderFromRow = (row: CommerceOrderRow): CommerceOrder => ({
  id: row.id,
  orderType: row.order_type === "sales_order" ? "sales_order" : "quotation",
  status: row.status as CommerceOrder["status"],
  clientEntityId: row.client_entity_id,
  clientName: row.client_name,
  warehouseId: row.warehouse_id,
  lineItems: row.line_items ?? [],
  totalHkd: Number(row.total_hkd ?? 0),
  costHkd: Number(row.cost_hkd ?? 0),
  stockDeducted: row.stock_deducted === true,
  settlementId: row.settlement_id ?? undefined,
  notes: row.notes ?? undefined,
  referenceNo: row.reference_no ?? undefined,
  issueDate: row.issue_date ?? undefined,
  verified: row.verified === true,
  importedFromInbox: row.imported_from_inbox === true,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const STAGES: SalesCampaignStage[] = [
  "Target",
  "Pitch Sent",
  "Interested",
  "Quoted",
  "Confirmed",
];

const poolEntryFromRow = (raw: unknown): SalesPoolEntry | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const entry = raw as Partial<SalesPoolEntry>;
  if (typeof entry.clientEntityId !== "string" || typeof entry.clientName !== "string") {
    return null;
  }
  const stage = STAGES.includes(entry.stage as SalesCampaignStage)
    ? (entry.stage as SalesCampaignStage)
    : "Target";
  return {
    clientEntityId: entry.clientEntityId,
    clientName: entry.clientName,
    stage,
    addedAt: typeof entry.addedAt === "string" ? entry.addedAt : new Date().toISOString(),
    notes: typeof entry.notes === "string" ? entry.notes : undefined,
    quotedAmountHkd:
      entry.quotedAmountHkd === undefined || entry.quotedAmountHkd === null
        ? undefined
        : Number(entry.quotedAmountHkd),
  };
};

const salesCampaignFromRow = (row: SalesCampaignRow): SalesCampaign => ({
  id: row.id,
  name: row.name,
  productFocus: row.product_focus ?? "",
  pitchDeckUrl: row.pitch_deck_url ?? undefined,
  owner: row.owner ?? "",
  status:
    row.status === "Planning" || row.status === "Completed" ? row.status : "Active",
  pool: Array.isArray(row.pool)
    ? row.pool
        .map(poolEntryFromRow)
        .filter((entry): entry is SalesPoolEntry => entry !== null)
    : [],
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const marketingAdRowFromDb = (row: MarketingAdRowDb): MarketingAdRow => ({
  id: row.id,
  parentId: row.parent_id ?? undefined,
  period: row.period ?? "",
  channel: row.channel ?? "",
  label: row.label,
  // Postgres returns `numeric` as a string — it is a number here.
  spendHkd: Number(row.spend_hkd ?? 0),
  revenueHkd: Number(row.revenue_hkd ?? 0),
  notes: row.notes ?? undefined,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const settlementFromRow = (row: SettlementRow): SettlementRecord => ({
  id: row.id,
  category: row.category as SettlementRecord["category"],
  direction: row.direction as SettlementRecord["direction"],
  entityType: row.entity_type as SettlementEntityType,
  entityId: row.entity_id,
  entityName: row.entity_name,
  referenceId: row.reference_id ?? undefined,
  description: row.description,
  // Postgres returns `numeric` as a string — it is a number here.
  amountHkd: Number(row.amount_hkd ?? 0),
  currency: "HKD",
  dueDate: row.due_date ?? undefined,
  status: row.status as SettlementRecord["status"],
  createdAt: row.created_at,
  approvedAt: row.approved_at ?? undefined,
  approvedBy: row.approved_by ?? undefined,
  lockedAt: row.locked_at ?? undefined,
  xeroRef: row.xero_ref ?? undefined,
  paidAt: row.paid_at ?? undefined,
  notes: row.notes ?? undefined,
  verified: row.verified === true,
  importedFromInbox: row.imported_from_inbox === true,
  expenseCategory: (row.expense_category ?? undefined) as SettlementRecord["expenseCategory"],
  receiptDate: row.receipt_date ?? undefined,
});

const INBOX_TYPES: DocumentInboxType[] = ["quotation", "invoice", "receipt"];
const INBOX_STATUSES: DocumentInboxStatus[] = ["pending", "imported", "dismissed"];

const documentInboxFromRow = (row: DocumentInboxRow): DocumentInboxItem => ({
  id: row.id,
  fileName: row.file_name,
  mimeType: row.mime_type,
  provider:
    row.provider === "openrouter" || row.provider === "manual" ? row.provider : "minimax",
  docType: (INBOX_TYPES as string[]).includes(row.doc_type)
    ? (row.doc_type as DocumentInboxType)
    : "quotation",
  status: (INBOX_STATUSES as string[]).includes(row.status)
    ? (row.status as DocumentInboxStatus)
    : "pending",
  verified: row.verified === true,
  imported: row.imported === true,
  payload: (row.extracted_payload ?? {
    amountHkd: 0,
    description: "",
    clientName: "",
    clientContacts: [],
    lineItems: [],
  }) as DocumentInboxPayload,
  linkedClientId: row.linked_client_id ?? undefined,
  linkedRecordType: row.linked_record_type
    ? (INBOX_TYPES as string[]).includes(row.linked_record_type)
      ? (row.linked_record_type as DocumentInboxType)
      : undefined
    : undefined,
  linkedRecordId: row.linked_record_id ?? undefined,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

// === Repository ===

export interface WorkspaceRepo {
  /** The workspace every statement in this repository is scoped to. */
  readonly workspaceId: string;

  loadEntities(): Promise<CrmEntity[]>;
  saveEntity(entity: CrmEntity): Promise<void>;
  deleteEntity(code: string): Promise<void>;

  loadSettlements(): Promise<SettlementRecord[]>;
  saveSettlement(settlement: SettlementRecord): Promise<void>;

  loadKols(): Promise<Kol[]>;
  saveKol(kol: Kol): Promise<void>;
  deleteKol(kolId: number): Promise<void>;

  loadCampaigns(): Promise<Campaign[]>;
  saveCampaign(campaign: Campaign): Promise<void>;
  deleteCampaign(campaignId: number): Promise<void>;

  loadApplications(): Promise<Application[]>;
  saveApplication(application: Application): Promise<void>;

  loadCommerceProducts(): Promise<CommerceProduct[]>;
  saveCommerceProduct(product: CommerceProduct): Promise<void>;
  loadCommerceOrders(): Promise<CommerceOrder[]>;
  saveCommerceOrder(order: CommerceOrder): Promise<void>;

  loadSalesCampaigns(): Promise<SalesCampaign[]>;
  saveSalesCampaign(campaign: SalesCampaign): Promise<void>;
  deleteSalesCampaign(id: string): Promise<void>;

  loadMarketingAdRows(): Promise<MarketingAdRow[]>;
  saveMarketingAdRow(row: MarketingAdRow): Promise<void>;
  deleteMarketingAdRow(id: string): Promise<void>;

  loadDocumentInbox(): Promise<DocumentInboxItem[]>;
  saveDocumentInboxItem(item: DocumentInboxItem): Promise<void>;
  deleteDocumentInboxItem(id: string): Promise<void>;
}

/**
 * Builds a repository bound to one workspace.
 *
 * Every statement carries the workspace id, and row level security
 * checks the membership again on the server — the two must agree, so a
 * bug in this file cannot reach another tenant's rows.
 */
export const createWorkspaceRepo = (workspaceId: string): WorkspaceRepo => {
  const client = requireClient();

  return {
    workspaceId,

    // --- CRM entities (clients, suppliers, staff) ---

    async loadEntities(): Promise<CrmEntity[]> {
      const { data, error } = await client
        .from("crm_entities")
        .select("*")
        .eq("workspace_id", workspaceId)
        .neq("type", "kol");
      if (error) throw new Error(describe(error, "Could not load the CRM depot."));
      return asRows<CrmEntityRow>(data).map(entityFromRow);
    },

    async saveEntity(entity: CrmEntity): Promise<void> {
      await enqueue(workspaceId, async () => {
      const { error } = await client.from("crm_entities").upsert(
        {
          workspace_id: workspaceId,
          code: entity.id,
          type: entity.type,
          name: entity.name,
          contact_person: entity.contactPerson ?? null,
          whatsapp: entity.whatsapp,
          email: entity.email,
          status: entity.status,
          client_stage: entity.clientStage ?? "active",
          contacts: entity.contacts ?? [],
          tags: entity.tags,
          notes: entity.notes ?? null,
          payout_details: entity.payoutDetails ?? null,
          category: entity.category ?? null,
          folder_url: entity.folderUrl ?? null,
          historical_amount_hkd: entity.historicalAmountHkd ?? 0,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "workspace_id,code" },
      );
      if (error) throw new Error(describe(error, "Could not save the CRM record."));
      });
    },

    async deleteEntity(code: string): Promise<void> {
      await enqueue(workspaceId, async () => {
      const { error } = await client
        .from("crm_entities")
        .delete()
        .eq("workspace_id", workspaceId)
        .eq("code", code);
      if (error) throw new Error(describe(error, "Could not remove the CRM record."));
      });
    },

    // --- Settlements ledger ---

    async loadSettlements(): Promise<SettlementRecord[]> {
      const { data, error } = await client
        .from("settlements_ledger")
        .select("*")
        .eq("workspace_id", workspaceId);
      if (error) throw new Error(describe(error, "Could not load the settlements ledger."));
      return asRows<SettlementRow>(data).map(settlementFromRow);
    },

    async saveSettlement(settlement: SettlementRecord): Promise<void> {
      await enqueue(workspaceId, async () => {
      const { error } = await client.from("settlements_ledger").upsert(
        {
          id: settlement.id,
          workspace_id: workspaceId,
          category: settlement.category,
          direction: settlement.direction,
          entity_type: settlement.entityType,
          entity_id: settlement.entityId,
          entity_name: settlement.entityName,
          reference_id: settlement.referenceId ?? null,
          description: settlement.description,
          amount_hkd: settlement.amountHkd,
          currency: settlement.currency,
          due_date: settlement.dueDate ?? null,
          status: settlement.status,
          verified: settlement.verified === true,
          imported_from_inbox: settlement.importedFromInbox === true,
          expense_category: settlement.expenseCategory ?? null,
          receipt_date: settlement.receiptDate ?? null,
          approved_at: settlement.approvedAt ?? null,
          approved_by: settlement.approvedBy ?? null,
          locked_at: settlement.lockedAt ?? null,
          xero_ref: settlement.xeroRef ?? null,
          paid_at: settlement.paidAt ?? null,
          notes: settlement.notes ?? null,
          created_at: settlement.createdAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" },
      );
      if (error) throw new Error(describe(error, "Could not save the settlement."));
      });
    },

    // --- KOLs (a crm_entities row plus its kol_profiles row) ---

    async loadKols(): Promise<Kol[]> {
      const [profileResult, entityResult] = await Promise.all([
        client.from("kol_profiles").select("*").eq("workspace_id", workspaceId),
        client.from("crm_entities").select("*").eq("workspace_id", workspaceId).eq("type", "kol"),
      ]);
      if (profileResult.error) {
        throw new Error(describe(profileResult.error, "Could not load the KOL profiles."));
      }
      if (entityResult.error) {
        throw new Error(describe(entityResult.error, "Could not load the KOL records."));
      }
      const entities = asRows<CrmEntityRow>(entityResult.data);
      const byEntityId = new Map(entities.map((row) => [row.id, row]));
      return asRows<KolProfileRow>(profileResult.data).map((profile) =>
        kolFromRows(profile, byEntityId.get(profile.entity_id)),
      );
    },

    async saveKol(kol: Kol): Promise<void> {
      await enqueue(workspaceId, async () => {
      const entityResult = await client
        .from("crm_entities")
        .upsert(
          {
            workspace_id: workspaceId,
            code: kolEntityCode(kol.handle),
            legacy_id: kol.id,
            type: "kol",
            name: kol.name,
            whatsapp: kol.whatsapp,
            email: kol.email,
            status: kol.status,
            tags: kol.tags,
            notes: kol.notes ?? null,
            payout_details: kol.payoutDetails ?? null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "workspace_id,legacy_id" },
        )
        .select("id")
        .single();
      if (entityResult.error) {
        throw new Error(describe(entityResult.error, "Could not save the KOL record."));
      }
      const entityId = (entityResult.data as { id?: string } | null)?.id;
      if (!entityId) throw new Error("The KOL record was saved but no id came back.");

      const profileResult = await client.from("kol_profiles").upsert(
        {
          entity_id: entityId,
          workspace_id: workspaceId,
          handle: kol.handle,
          primary_platform: kol.primaryPlatform,
          platforms: kol.platforms,
          followers: kol.followers,
          er: kol.er,
          tier: kol.tier,
          rate_card: kol.rateCard,
          source: kol.source,
          rating: kol.rating,
          niches: kol.niches,
          region: kol.region,
          avatar: kol.avatar,
          last_contacted_at: kol.lastContactedAt ?? null,
          posts: kol.posts,
          profile_url: kol.profileUrl ?? null,
          shipping_address: kol.shippingAddress ?? null,
          lists: kol.lists ?? [],
          last_synced_at: kol.lastSyncedAt ?? null,
          reliability: kol.reliability ?? null,
        },
        { onConflict: "entity_id" },
      );
      if (profileResult.error) {
        throw new Error(describe(profileResult.error, "Could not save the KOL profile."));
      }
      });
    },

    async deleteKol(kolId: number): Promise<void> {
      await enqueue(workspaceId, async () => {
      const { error } = await client
        .from("crm_entities")
        .delete()
        .eq("workspace_id", workspaceId)
        .eq("legacy_id", kolId)
        .eq("type", "kol");
      if (error) {
        throw new Error(
          describe(error, "Could not remove the KOL — they may still have applications."),
        );
      }
      });
    },

    // --- Campaigns ---

    async loadCampaigns(): Promise<Campaign[]> {
      const { data, error } = await client
        .from("campaigns")
        .select("*")
        .eq("workspace_id", workspaceId);
      if (error) throw new Error(describe(error, "Could not load the campaigns."));
      return asRows<CampaignRow>(data).map(campaignFromRow);
    },

    async saveCampaign(campaign: Campaign): Promise<void> {
      await enqueue(workspaceId, async () => {
      const { error } = await client.from("campaigns").upsert(
        {
          workspace_id: workspaceId,
          legacy_id: campaign.id,
          slug: campaign.slug,
          name: campaign.name,
          status: campaign.status,
          payload: campaign,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "workspace_id,legacy_id" },
      );
      if (error) throw new Error(describe(error, "Could not save the campaign."));
      });
    },

    async deleteCampaign(campaignId: number): Promise<void> {
      await enqueue(workspaceId, async () => {
      const { error } = await client
        .from("campaigns")
        .delete()
        .eq("workspace_id", workspaceId)
        .eq("legacy_id", campaignId);
      if (error) throw new Error(describe(error, "Could not remove the campaign."));
      });
    },

    // --- Applications ---

    async loadApplications(): Promise<Application[]> {
      const { data, error } = await client
        .from("applications")
        .select("*")
        .eq("workspace_id", workspaceId);
      if (error) throw new Error(describe(error, "Could not load the applications."));
      return asRows<ApplicationRow>(data).map(applicationFromRow);
    },

    async saveApplication(application: Application): Promise<void> {
      await enqueue(workspaceId, async () => {
      // The foreign keys point at uuid columns, so the legacy numeric ids
      // carried in the payload are resolved to their rows first.
      const campaignResult = await client
        .from("campaigns")
        .select("id")
        .eq("workspace_id", workspaceId)
        .eq("legacy_id", application.campaignId)
        .maybeSingle();
      if (campaignResult.error) {
        throw new Error(describe(campaignResult.error, "Could not find the campaign."));
      }
      const campaignId = (campaignResult.data as { id?: string } | null)?.id;
      if (!campaignId) throw new Error("The campaign for this application no longer exists.");

      const kolResult = await client
        .from("crm_entities")
        .select("id")
        .eq("workspace_id", workspaceId)
        .eq("legacy_id", application.kolId)
        .eq("type", "kol")
        .maybeSingle();
      if (kolResult.error) {
        throw new Error(describe(kolResult.error, "Could not find the KOL record."));
      }
      const kolEntityId = (kolResult.data as { id?: string } | null)?.id;
      if (!kolEntityId) throw new Error("The KOL for this application no longer exists.");

      const { error } = await client.from("applications").upsert(
        {
          id: application.id,
          workspace_id: workspaceId,
          campaign_id: campaignId,
          kol_entity_id: kolEntityId,
          status: application.status,
          payload: application,
          settlement_id: application.settlementId ?? null,
          applied_at: application.appliedAt,
          updated_at: new Date().toISOString(),
          /*
           * Written to the dedicated columns and the payload: the columns are
           * what the public confirm functions query by, the payload is what
           * the dashboard hydrates from.
           */
          confirm_token: application.confirmToken ?? null,
          outreach_tier: application.outreachTier ?? null,
          fulfillment_method: application.fulfillmentMethod ?? null,
          shipping_recipient: application.shippingRecipient ?? null,
          shipping_phone: application.shippingPhone ?? null,
          shipping_address: application.shippingAddress ?? null,
          pickup_preferred_date: application.pickupPreferredDate ?? null,
          confirmed_at: application.confirmedAt ?? null,
          terms_accepted_at: application.termsAcceptedAt ?? null,
        },
        { onConflict: "id" },
      );
      if (error) throw new Error(describe(error, "Could not save the application."));
      });
    },

    // --- Commerce products ---

    async loadCommerceProducts(): Promise<CommerceProduct[]> {
      const { data, error } = await client
        .from("commerce_products")
        .select("*")
        .eq("workspace_id", workspaceId);
      if (error) throw new Error(describe(error, "Could not load the product list."));
      return asRows<CommerceProductRow>(data).map(productFromRow);
    },

    async saveCommerceProduct(product: CommerceProduct): Promise<void> {
      await enqueue(workspaceId, async () => {
        /*
         * The conflict target is the SKU, not the id: the database owns the
         * product uuid, so a product created offline is matched by its SKU
         * rather than by the placeholder id it was created with.
         */
        const { error } = await client.from("commerce_products").upsert(
          {
            workspace_id: workspaceId,
            sku: product.sku,
            name: product.name,
            unit_price_hkd: product.unitPriceHkd,
            unit_cost_hkd: product.unitCostHkd,
            stock_by_warehouse: product.stockByWarehouse,
            reorder_threshold: product.reorderThreshold,
            status: product.status,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "workspace_id,sku" },
        );
        if (error) throw new Error(describe(error, "Could not save the product."));
      });
    },

    // --- Commerce orders ---

    async loadCommerceOrders(): Promise<CommerceOrder[]> {
      const { data, error } = await client
        .from("commerce_orders")
        .select("*")
        .eq("workspace_id", workspaceId);
      if (error) throw new Error(describe(error, "Could not load the orders."));
      return asRows<CommerceOrderRow>(data).map(orderFromRow);
    },

    async saveCommerceOrder(order: CommerceOrder): Promise<void> {
      await enqueue(workspaceId, async () => {
        const { error } = await client.from("commerce_orders").upsert(
          {
            id: order.id,
            workspace_id: workspaceId,
            order_type: order.orderType,
            status: order.status,
            client_entity_id: order.clientEntityId,
            client_name: order.clientName,
            warehouse_id: order.warehouseId,
            line_items: order.lineItems,
            total_hkd: order.totalHkd,
            cost_hkd: order.costHkd,
            stock_deducted: order.stockDeducted,
            settlement_id: order.settlementId ?? null,
            notes: order.notes ?? null,
            reference_no: order.referenceNo ?? null,
            issue_date: order.issueDate ?? null,
            verified: order.verified === true,
            imported_from_inbox: order.importedFromInbox === true,
            created_at: order.createdAt,
            updated_at: order.updatedAt,
          },
          { onConflict: "id" },
        );
        if (error) throw new Error(describe(error, "Could not save the order."));
      });
    },

    // --- Sales campaigns (the product-side pipeline, not KOL campaigns) ---

    async loadSalesCampaigns(): Promise<SalesCampaign[]> {
      const { data, error } = await client
        .from("sales_campaigns")
        .select("*")
        .eq("workspace_id", workspaceId)
        .order("updated_at", { ascending: false });
      if (error) throw new Error(describe(error, "Could not load the sales campaigns."));
      return asRows<SalesCampaignRow>(data).map(salesCampaignFromRow);
    },

    async saveSalesCampaign(campaign: SalesCampaign): Promise<void> {
      await enqueue(workspaceId, async () => {
        const { error } = await client.from("sales_campaigns").upsert(
          {
            id: campaign.id,
            workspace_id: workspaceId,
            name: campaign.name,
            product_focus: campaign.productFocus,
            pitch_deck_url: campaign.pitchDeckUrl ?? null,
            owner: campaign.owner,
            status: campaign.status,
            pool: campaign.pool,
            created_at: campaign.createdAt,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "id" },
        );
        if (error) throw new Error(describe(error, "Could not save the sales campaign."));
      });
    },

    async deleteSalesCampaign(id: string): Promise<void> {
      await enqueue(workspaceId, async () => {
        const { error } = await client
          .from("sales_campaigns")
          .delete()
          .eq("workspace_id", workspaceId)
          .eq("id", id);
        if (error) throw new Error(describe(error, "Could not remove the sales campaign."));
      });
    },

    // --- Marketing ad spend rows (Ad Spend & ROAS tracker) ---

    async loadMarketingAdRows(): Promise<MarketingAdRow[]> {
      const { data, error } = await client
        .from("marketing_ad_rows")
        .select("*")
        .eq("workspace_id", workspaceId)
        .order("period", { ascending: false })
        .order("created_at", { ascending: true });
      if (error) throw new Error(describe(error, "Could not load the ad spend rows."));
      return asRows<MarketingAdRowDb>(data).map(marketingAdRowFromDb);
    },

    async saveMarketingAdRow(row: MarketingAdRow): Promise<void> {
      await enqueue(workspaceId, async () => {
        const { error } = await client.from("marketing_ad_rows").upsert(
          {
            id: row.id,
            workspace_id: workspaceId,
            parent_id: row.parentId ?? null,
            period: row.period,
            channel: row.channel,
            label: row.label,
            spend_hkd: row.spendHkd,
            revenue_hkd: row.revenueHkd,
            notes: row.notes ?? null,
            created_at: row.createdAt,
            updated_at: row.updatedAt,
          },
          { onConflict: "id" },
        );
        if (error) throw new Error(describe(error, "Could not save the ad spend row."));
      });
    },

    async deleteMarketingAdRow(id: string): Promise<void> {
      await enqueue(workspaceId, async () => {
        const { error } = await client
          .from("marketing_ad_rows")
          .delete()
          .eq("workspace_id", workspaceId)
          .eq("id", id);
        if (error) throw new Error(describe(error, "Could not remove the ad spend row."));
      });
    },

    // --- Document Staging Inbox ---

    async loadDocumentInbox(): Promise<DocumentInboxItem[]> {
      const { data, error } = await client
        .from("document_inbox")
        .select("*")
        .eq("workspace_id", workspaceId)
        .order("created_at", { ascending: false });
      if (error) throw new Error(describe(error, "Could not load the document inbox."));
      return asRows<DocumentInboxRow>(data).map(documentInboxFromRow);
    },

    async saveDocumentInboxItem(item: DocumentInboxItem): Promise<void> {
      await enqueue(workspaceId, async () => {
        const { error } = await client.from("document_inbox").upsert(
          {
            id: item.id,
            workspace_id: workspaceId,
            file_name: item.fileName,
            mime_type: item.mimeType,
            provider: item.provider,
            doc_type: item.docType,
            status: item.status,
            verified: item.verified,
            imported: item.imported,
            extracted_payload: item.payload,
            linked_client_id: item.linkedClientId ?? null,
            linked_record_type: item.linkedRecordType ?? null,
            linked_record_id: item.linkedRecordId ?? null,
            created_at: item.createdAt,
            updated_at: item.updatedAt,
          },
          { onConflict: "id" },
        );
        if (error) throw new Error(describe(error, "Could not save the document inbox item."));
      });
    },

    async deleteDocumentInboxItem(id: string): Promise<void> {
      await enqueue(workspaceId, async () => {
        const { error } = await client
          .from("document_inbox")
          .delete()
          .eq("workspace_id", workspaceId)
          .eq("id", id);
        if (error) throw new Error(describe(error, "Could not remove the document inbox item."));
      });
    },
  };
};
