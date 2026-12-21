import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  CheckCircle2,
  ExternalLink,
  Mail,
  MessageCircle,
  Package,
  Pencil,
  Plus,
  Printer,
  Receipt,
  UserCog,
  X,
} from "lucide-react";
import CommerceStatusBadge from "@/components/commerce/CommerceStatusBadge";
import NewQuotationDialog from "@/components/commerce/NewQuotationDialog";
import OrderPreviewModal from "@/components/commerce/OrderPreviewModal";
import EntityDialog from "@/components/crm/EntityDialog";
import BrandedDocumentModal from "@/components/shared/BrandedDocumentModal";
import SettlementStatusBadge from "@/components/shared/SettlementStatusBadge";
import { useCommerce } from "@/context/CommerceContext";
import { useCrmEntities, type StoredEntityType } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import {
  CLIENT_STAGE_LABELS,
  clientStageBadgeClass,
  clientStageOf,
} from "@/utils/clientStages";
import { daysOverdue, todayIso } from "@/utils/cashflow";
import { formatDay, formatHkd } from "@/utils/format";
import type {
  CrmContact,
  CrmEntity,
  PayoutMethod,
  SettlementRecord,
} from "@/types";

interface EntityDetailDrawerProps {
  entity: CrmEntity;
  /** Defaults to the entity's own type. */
  type?: StoredEntityType;
  onClose: () => void;
}

const typeMeta: Record<StoredEntityType, { label: string; icon: typeof Building2 }> = {
  client: { label: "Client", icon: Building2 },
  supplier: { label: "Supplier", icon: Package },
  staff: { label: "Staff member", icon: UserCog },
};

const payoutMethodLabels: Record<PayoutMethod, string> = {
  fps: "FPS",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
  other: "Other",
};

/** Digits-only WhatsApp number for wa.me, without the leading plus. */
const waDigits = (raw: string): string => raw.replace(/[^0-9]/g, "");

/** Ensures an external link carries a scheme so the browser opens it. */
const externalHref = (raw: string): string => {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return "https://" + trimmed.replace(/^\/+/, "");
};

const isOpen = (record: SettlementRecord): boolean =>
  record.status !== "paid" && record.status !== "draft";

const isOverdue = (record: SettlementRecord): boolean =>
  isOpen(record) && daysOverdue(record, todayIso()) > 0;

/**
 * The counterparty file behind one client or supplier.
 *
 * Contact actions first — WhatsApp and email in one click — then the money
 * position the founder actually checks: Total Revenue / Total Spend (the
 * Excel baseline plus everything billed in LegionOne), Open AR/AP, Overdue
 * AR or Next Due Date, the external folder and the recent ledger rows.
 */
const EntityDetailDrawer = ({ entity, type, onClose }: EntityDetailDrawerProps) => {
  const { getEntityById } = useCrmEntities();
  const { settlements, toggleSettlementVerified, markPaid } = useSettlements();
  const { orders, toggleOrderVerified, confirmSalesOrder, issueLockedInvoiceFromOrder } =
    useCommerce();
  const [editOpen, setEditOpen] = useState(false);
  const [previewOrderId, setPreviewOrderId] = useState<string | null>(null);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [previewSettlementId, setPreviewSettlementId] = useState<string | null>(null);
  const [docNotice, setDocNotice] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);

  const convertOrderToInvoice = (orderId: string) => {
    setDocNotice(null);
    setDocError(null);
    const target = orders.find((candidate) => candidate.id === orderId);
    if (!target) return;
    if (!target.stockDeducted) {
      const check = confirmSalesOrder(orderId);
      if (!check.ok) {
        const detail = check.shortages
          .map(
            (shortage) =>
              shortage.sku +
              " needs " +
              String(shortage.required) +
              ", " +
              String(shortage.available) +
              " available",
          )
          .join("; ");
        setDocError(
          detail
            ? "Not enough stock to convert — " + detail + "."
            : "This order cannot be converted right now.",
        );
        return;
      }
    }
    const created = issueLockedInvoiceFromOrder(orderId);
    if (!created) {
      setDocError("This order already has an invoice.");
      return;
    }
    setDocNotice(
      "Invoice " +
        created.id +
        " created in Invoices & Settlements — click PDF / Print or Mark Paid for Receipt.",
    );
  };

  // Read the live record so an edit inside the drawer shows up immediately.
  const live = getEntityById(entity.id) ?? entity;
  const kind: StoredEntityType =
    type ?? (live.type === "kol" ? "client" : live.type);
  const meta = typeMeta[kind];
  const Icon = meta.icon;

  // Escape closes the drawer — unless a dialog or preview is open on top of it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !editOpen &&
        !previewOrderId &&
        !quoteOpen &&
        !previewSettlementId
      ) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, editOpen, previewOrderId, quoteOpen, previewSettlementId]);

  const ledgerRows = useMemo(
    () =>
      settlements
        .filter((record) => record.entityId === live.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [settlements, live.id],
  );

  const money = useMemo(() => {
    const category =
      kind === "client" ? "client_invoice" : kind === "supplier" ? "supplier_bill" : null;
    const relevant = category
      ? settlements.filter(
          (record) => record.entityId === live.id && record.category === category,
        )
      : [];
    const drafts = relevant.filter((record) => record.status === "draft");
    const billed = relevant
      .filter((record) => record.status !== "draft")
      .reduce((sum, record) => sum + record.amountHkd, 0);
    const open = relevant.filter(isOpen);
    const overdue = open.filter(isOverdue);
    const dueDates = open
      .map((record) => record.dueDate)
      .filter((due): due is string => typeof due === "string" && due.length > 0)
      .sort();
    const baseline = live.historicalAmountHkd ?? 0;
    return {
      baseline,
      billed,
      total: baseline + billed,
      draftTotal: drafts.reduce((sum, record) => sum + record.amountHkd, 0),
      draftCount: drafts.length,
      openTotal: open.reduce((sum, record) => sum + record.amountHkd, 0),
      openCount: open.length,
      overdueTotal: overdue.reduce((sum, record) => sum + record.amountHkd, 0),
      overdueCount: overdue.length,
      nextDue: dueDates[0],
    };
  }, [settlements, live.id, live.historicalAmountHkd, kind]);

  const clientOrders = useMemo(
    () =>
      orders
        .filter((order) => order.clientEntityId === live.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [orders, live.id],
  );

  const quoted = useMemo(() => {
    const openQuotes = clientOrders.filter(
      (order) =>
        order.orderType === "quotation" &&
        order.status !== "cancelled" &&
        order.status !== "invoiced",
    );
    return {
      total: openQuotes.reduce((sum, order) => sum + order.totalHkd, 0),
      count: openQuotes.length,
    };
  }, [clientOrders]);

  const previewOrder = previewOrderId
    ? orders.find((order) => order.id === previewOrderId) ?? null
    : null;

  const previewSettlement = previewSettlementId
    ? settlements.find((record) => record.id === previewSettlementId) ?? null
    : null;

  const displayContacts = useMemo<CrmContact[]>(() => {
    if (live.contacts && live.contacts.length > 0) return live.contacts;
    if (live.contactPerson || live.whatsapp || live.email) {
      return [
        {
          id: "legacy-primary",
          name: live.contactPerson?.trim() || live.name,
          whatsapp: live.whatsapp.trim() || undefined,
          email: live.email.trim() || undefined,
          isPrimary: true,
        },
      ];
    }
    return [];
  }, [live]);

  const clientStage = clientStageOf(live.clientStage);

  const wa = waDigits(live.whatsapp);
  const dialogType: StoredEntityType | null =
    live.type === "client" || live.type === "supplier" || live.type === "staff"
      ? live.type
      : null;

  const tags = live.tags ?? [];
  const hasPayout =
    live.payoutDetails !== undefined &&
    (live.payoutDetails.accountName.length > 0 ||
      live.payoutDetails.accountRef.length > 0 ||
      (live.payoutDetails.bankName ?? "").length > 0 ||
      (live.payoutDetails.monthlyBaseAmount ?? 0) > 0);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label={"Close " + live.name}
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
      />

      <aside className="relative w-full sm:max-w-lg h-full bg-white shadow-2xl flex flex-col">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200/80">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                <Icon size={12} /> {meta.label}
              </span>
              <span className="text-[11px] font-mono text-slate-400">{live.id}</span>
              {live.category ? (
                <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                  {live.category}
                </span>
              ) : null}
              {kind === "client" ? (
                <span
                  className={
                    "px-2 py-0.5 text-[10px] font-medium rounded-full border " +
                    clientStageBadgeClass(clientStage)
                  }
                >
                  {CLIENT_STAGE_LABELS[clientStage]}
                </span>
              ) : (
                <span
                  className={
                    "px-2 py-0.5 text-[10px] font-medium rounded-full border " +
                    (live.status === "active"
                      ? "bg-emerald-100 text-emerald-700 border-emerald-200"
                      : "bg-slate-100 text-slate-600 border-slate-200")
                  }
                >
                  {live.status === "active" ? "Active" : "Inactive"}
                </span>
              )}
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mt-1 break-words">
              {live.name}
            </h2>
            {live.contactPerson ? (
              <p className="text-xs text-slate-500 mt-0.5">
                Contact: {live.contactPerson}
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {dialogType ? (
              <button
                type="button"
                onClick={() => setEditOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:border-slate-400"
              >
                <Pencil size={13} /> Edit
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 text-slate-400 hover:text-slate-600"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* Multi-contact list */}
          <section>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Contacts ({displayContacts.length})
              </p>
              {live.contactPerson && displayContacts.length === 0 ? (
                <span className="text-[11px] text-slate-400">
                  Legacy contact only
                </span>
              ) : null}
            </div>
            {displayContacts.length === 0 ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {wa ? (
                  <a
                    href={"https://wa.me/" + wa}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                  >
                    <MessageCircle size={13} /> WhatsApp {live.whatsapp}
                  </a>
                ) : null}
                {live.email ? (
                  <a
                    href={"mailto:" + live.email}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#0066cc]/20 bg-[#0066cc]/5 text-[#0066cc] hover:bg-[#0066cc]/10"
                  >
                    <Mail size={13} /> {live.email}
                  </a>
                ) : null}
                {!wa && !live.email ? (
                  <span className="text-xs text-slate-400">No contacts on file</span>
                ) : null}
              </div>
            ) : (
              <ul className="mt-2 space-y-2">
                {displayContacts.map((contact) => {
                  const contactWa = contact.whatsapp
                    ? waDigits(contact.whatsapp)
                    : "";
                  return (
                    <li
                      key={contact.id}
                      className="rounded-lg border border-slate-200/80 bg-white px-3 py-2.5"
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900 break-words">
                          {contact.name}
                        </span>
                        {contact.role ? (
                          <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                            {contact.role}
                          </span>
                        ) : null}
                        {contact.isPrimary ? (
                          <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-[#0066cc]/10 text-[#0066cc] border border-[#0066cc]/20">
                            Primary
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {contact.whatsapp ? (
                          <a
                            href={"https://wa.me/" + contactWa}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 max-w-full"
                          >
                            <MessageCircle size={12} className="shrink-0" />
                            <span className="break-all">{contact.whatsapp}</span>
                          </a>
                        ) : null}
                        {contact.email ? (
                          <a
                            href={"mailto:" + contact.email}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-lg border border-[#0066cc]/20 bg-[#0066cc]/5 text-[#0066cc] hover:bg-[#0066cc]/10 max-w-full"
                          >
                            <Mail size={12} className="shrink-0" />
                            <span className="break-all">{contact.email}</span>
                          </a>
                        ) : null}
                        {!contact.whatsapp && !contact.email ? (
                          <span className="text-[11px] text-slate-400">
                            No phone or email
                          </span>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Financial summary */}
          <section>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {kind === "client"
                ? "Client Money"
                : kind === "supplier"
                  ? "Spend"
                  : "Monthly payout"}
            </p>
            {kind === "client" ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
                <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    Quoted Value
                  </p>
                  <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatHkd(quoted.total)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {quoted.count} open quotation{quoted.count === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    Invoiced Value
                  </p>
                  <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatHkd(money.total)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {formatHkd(money.baseline)} baseline + {formatHkd(money.billed)} invoiced
                  </p>
                  {money.draftCount > 0 ? (
                    <p className="text-[10px] text-amber-600 mt-0.5 tabular-nums">
                      + {formatHkd(money.draftTotal)} draft pending ({money.draftCount})
                    </p>
                  ) : null}
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    Open AR
                  </p>
                  <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatHkd(money.openTotal)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {money.openCount} invoice{money.openCount === 1 ? "" : "s"}
                  </p>
                  {money.overdueCount > 0 ? (
                    <p className="text-[10px] text-rose-600 mt-0.5 tabular-nums">
                      {formatHkd(money.overdueTotal)} overdue ({money.overdueCount})
                    </p>
                  ) : null}
                </div>
              </div>
            ) : kind === "supplier" ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
                <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    Total Spend
                  </p>
                  <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatHkd(money.total)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {formatHkd(money.baseline)} baseline + {formatHkd(money.billed)} billed
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    Open AP
                  </p>
                  <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatHkd(money.openTotal)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {money.openCount} bill{money.openCount === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    Next Due Date
                  </p>
                  <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {money.nextDue ? formatDay(money.nextDue) : "—"}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    earliest open bill
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2">
                <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    Monthly Base Payout
                  </p>
                  <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatHkd(live.payoutDetails?.monthlyBaseAmount ?? 0)}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    Payout Day
                  </p>
                  <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {live.payoutDetails?.payoutDayOfMonth
                      ? "Day " + live.payoutDetails.payoutDayOfMonth
                      : "—"}
                  </p>
                </div>
              </div>
            )}
          </section>

          {/* Quotations & Orders (clients) */}
          {kind === "client" ? (
            <section>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Quotations &amp; Orders
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {clientOrders.length} total
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuoteOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md bg-[#0066cc] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#0055ad]"
                  >
                    <Plus size={12} /> New Quotation
                  </button>
                </div>
              </div>
              {clientOrders.length === 0 ? (
                <p className="mt-2 text-xs text-slate-400 rounded-lg border border-dashed border-slate-200 px-3 py-3">
                  No quotations or orders yet. Confirmed quotations from the Document
                  Inbox appear here.
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {clientOrders.map((order) => {
                    const reference = order.referenceNo || order.id;
                    const lineSummary =
                      order.lineItems.length === 0
                        ? "No line items"
                        : order.lineItems
                            .map(
                              (line) =>
                                line.quantity + " × " + (line.name || line.sku),
                            )
                            .join(" · ");
                    return (
                      <li
                        key={order.id}
                        className="rounded-lg border border-slate-200/80 bg-white px-3 py-2.5"
                      >
                        <div className="flex items-start gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewOrderId(order.id)}
                            className="min-w-0 flex-1 text-left group"
                            title="Open order preview"
                          >
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-semibold text-slate-900 break-all group-hover:text-[#0066cc] group-hover:underline">
                                {reference}
                              </span>
                              <span className="px-1.5 py-0.5 text-[10px] font-medium rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                                {order.orderType === "quotation"
                                  ? "Quotation"
                                  : "Sales Order"}
                              </span>
                              <CommerceStatusBadge status={order.status} />
                              {order.issueDate ? (
                                <span className="text-[10px] text-slate-400 tabular-nums">
                                  Issued {formatDay(order.issueDate)}
                                </span>
                              ) : null}
                            </div>
                            <p className="text-xs text-slate-600 mt-1 break-words">
                              {lineSummary}
                            </p>
                            <p className="text-sm font-semibold text-slate-900 tabular-nums mt-1">
                              {formatHkd(order.totalHkd)}
                            </p>
                          </button>
                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={order.verified === true}
                                onChange={(event) =>
                                  toggleOrderVerified(order.id, event.target.checked)
                                }
                                aria-label={"已核對 " + reference}
                                title="已核對 Verified"
                                className="h-3.5 w-3.5 rounded border-slate-300 accent-emerald-600 focus:ring-emerald-500"
                              />
                              <span>已核對</span>
                            </label>
                            <label
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium"
                              title="已導入 — imported from Document Inbox"
                            >
                              <input
                                type="checkbox"
                                checked={order.importedFromInbox === true}
                                disabled
                                readOnly
                                aria-label={"已導入 " + reference}
                                className="h-3.5 w-3.5 rounded border-slate-300 accent-emerald-600 disabled:opacity-100"
                              />
                              <span
                                className={
                                  order.importedFromInbox
                                    ? "text-emerald-600"
                                    : "text-slate-400"
                                }
                              >
                                已導入
                              </span>
                            </label>
                            {order.status !== "invoiced" &&
                            order.status !== "cancelled" &&
                            !order.settlementId ? (
                              <button
                                type="button"
                                onClick={() => convertOrderToInvoice(order.id)}
                                className="inline-flex items-center gap-1 rounded-md bg-[#0066cc] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#0055ad]"
                              >
                                <Receipt size={12} /> To Invoice
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {docError ? (
                <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {docError}
                </p>
              ) : null}
              {docNotice ? (
                <p className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  {docNotice}
                </p>
              ) : null}
            </section>
          ) : null}

          {/* External folder */}
          {live.folderUrl ? (
            <section>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Folder / Sheet
              </p>
              <a
                href={externalHref(live.folderUrl)}
                target="_blank"
                rel="noreferrer noopener"
                className="mt-2 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#0066cc]/30 text-[#0066cc] hover:bg-[#0066cc]/5 max-w-full"
              >
                <ExternalLink size={13} className="shrink-0" />
                <span className="truncate">Open Folder / Sheet</span>
              </a>
            </section>
          ) : null}

          {/* Payout details */}
          {hasPayout && live.payoutDetails ? (
            <section>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Payout / Bank details
              </p>
              <dl className="mt-2 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-slate-400">Method</dt>
                  <dd className="text-slate-800">{payoutMethodLabels[live.payoutDetails.method]}</dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-slate-400">Account name</dt>
                  <dd className="text-slate-800 break-words">
                    {live.payoutDetails.accountName || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-slate-400">
                    FPS / account no.
                  </dt>
                  <dd className="text-slate-800 font-mono text-xs break-all">
                    {live.payoutDetails.accountRef || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-slate-400">Bank</dt>
                  <dd className="text-slate-800">{live.payoutDetails.bankName || "—"}</dd>
                </div>
              </dl>
            </section>
          ) : null}

          {/* Notes & tags */}
          {live.notes || tags.length > 0 ? (
            <section>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Notes &amp; tags
              </p>
              {tags.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-slate-100 text-slate-600"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
              {live.notes ? (
                <p className="mt-2 text-sm text-slate-600 whitespace-pre-wrap">{live.notes}</p>
              ) : null}
            </section>
          ) : null}

          {/* Invoices & Settlements (clients) / recent ledger rows (other types) */}
          {kind === "client" ? (
            <section>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Invoices &amp; Settlements
                </p>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {ledgerRows.length} total
                </span>
              </div>
              {ledgerRows.length === 0 ? (
                <p className="mt-2 text-xs text-slate-400 rounded-lg border border-dashed border-slate-200 px-3 py-3">
                  No invoices or settlements yet. Imported invoices and receipts land
                  here as drafts.
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {ledgerRows.map((record) => {
                    const reference = record.referenceId || record.id;
                    return (
                      <li
                        key={record.id}
                        className="rounded-lg border border-slate-200/80 bg-white px-3 py-2.5"
                      >
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-semibold text-slate-900 break-all">
                                {reference}
                              </span>
                              <SettlementStatusBadge status={record.status} />
                            </div>
                            <p className="text-xs text-slate-600 mt-1 break-words">
                              {record.description}
                            </p>
                            <div className="flex items-center gap-2 flex-wrap mt-1">
                              <p className="text-sm font-semibold text-slate-900 tabular-nums">
                                {formatHkd(record.amountHkd)}
                              </p>
                              <span className="text-[10px] text-slate-400">
                                {record.dueDate
                                  ? "Due " + formatDay(record.dueDate)
                                  : "No due date"}
                              </span>
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={record.verified === true}
                                onChange={(event) =>
                                  toggleSettlementVerified(
                                    record.id,
                                    event.target.checked,
                                  )
                                }
                                aria-label={"已核對 " + reference}
                                title="已核對 Verified — amount stays frozen once locked"
                                className="h-3.5 w-3.5 rounded border-slate-300 accent-emerald-600 focus:ring-emerald-500"
                              />
                              <span>已核對</span>
                            </label>
                            <label
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium"
                              title="已導入 — imported from Document Inbox"
                            >
                              <input
                                type="checkbox"
                                checked={record.importedFromInbox === true}
                                disabled
                                readOnly
                                aria-label={"已導入 " + reference}
                                className="h-3.5 w-3.5 rounded border-slate-300 accent-emerald-600 disabled:opacity-100"
                              />
                              <span
                                className={
                                  record.importedFromInbox
                                    ? "text-emerald-600"
                                    : "text-slate-400"
                                }
                              >
                                已導入
                              </span>
                            </label>
                            {record.category === "client_invoice" &&
                            (record.status === "approved" ||
                              record.status === "locked" ||
                              record.status === "synced_to_xero") ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setDocError(null);
                                  markPaid(record.id);
                                  setDocNotice(
                                    (record.referenceId || record.id) +
                                      " marked Paid — click PDF / Print for Official Receipt.",
                                  );
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                              >
                                <CheckCircle2 size={12} /> Mark Paid
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => setPreviewSettlementId(record.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0066cc] hover:text-[#0066cc]"
                            >
                              <Printer size={12} /> PDF / Print
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ) : ledgerRows.length > 0 ? (
            <section>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Recent ledger rows
              </p>
              <ul className="mt-2 divide-y divide-slate-100 border border-slate-200/80 rounded-lg overflow-hidden">
                {ledgerRows.slice(0, 6).map((record) => (
                  <li key={record.id} className="px-3 py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-800 truncate">
                        {record.description}
                      </p>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        {record.dueDate ? "Due " + formatDay(record.dueDate) : formatDay(record.createdAt)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-semibold text-slate-900 tabular-nums">
                        {formatHkd(record.amountHkd)}
                      </p>
                      <div className="mt-1">
                        <SettlementStatusBadge status={record.status} />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </aside>

      {previewOrder ? (
        <OrderPreviewModal
          order={previewOrder}
          onClose={() => setPreviewOrderId(null)}
        />
      ) : null}

      {quoteOpen ? (
        <NewQuotationDialog
          initialClientId={live.id}
          onClose={() => setQuoteOpen(false)}
        />
      ) : null}

      {previewSettlement ? (
        <BrandedDocumentModal
          settlement={previewSettlement}
          onClose={() => setPreviewSettlementId(null)}
        />
      ) : null}

      {editOpen && dialogType ? (
        <EntityDialog
          type={dialogType}
          entity={live}
          onClose={() => setEditOpen(false)}
        />
      ) : null}
    </div>
  );
};

export default EntityDetailDrawer;
