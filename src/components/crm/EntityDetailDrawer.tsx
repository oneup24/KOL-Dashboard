import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  ExternalLink,
  Mail,
  MessageCircle,
  Package,
  Pencil,
  UserCog,
  X,
} from "lucide-react";
import EntityDialog from "@/components/crm/EntityDialog";
import SettlementStatusBadge from "@/components/shared/SettlementStatusBadge";
import { useCrmEntities, type StoredEntityType } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import { daysOverdue, todayIso } from "@/utils/cashflow";
import { formatDay, formatHkd } from "@/utils/format";
import type { CrmEntity, PayoutMethod, SettlementRecord } from "@/types";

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
  const { settlements } = useSettlements();
  const [editOpen, setEditOpen] = useState(false);

  // Read the live record so an edit inside the drawer shows up immediately.
  const live = getEntityById(entity.id) ?? entity;
  const kind: StoredEntityType =
    type ?? (live.type === "kol" ? "client" : live.type);
  const meta = typeMeta[kind];
  const Icon = meta.icon;

  // Escape closes the drawer — unless the edit dialog is open on top of it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !editOpen) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, editOpen]);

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
      openTotal: open.reduce((sum, record) => sum + record.amountHkd, 0),
      openCount: open.length,
      overdueTotal: overdue.reduce((sum, record) => sum + record.amountHkd, 0),
      overdueCount: overdue.length,
      nextDue: dueDates[0],
    };
  }, [settlements, live.id, live.historicalAmountHkd, kind]);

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
          {/* Contact actions */}
          <section>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Contact
            </p>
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
              ) : (
                <span className="text-xs text-slate-400">No WhatsApp on file</span>
              )}
              {live.email ? (
                <a
                  href={"mailto:" + live.email}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#0066cc]/20 bg-[#0066cc]/5 text-[#0066cc] hover:bg-[#0066cc]/10"
                >
                  <Mail size={13} /> {live.email}
                </a>
              ) : (
                <span className="text-xs text-slate-400">No email on file</span>
              )}
            </div>
          </section>

          {/* Financial summary */}
          <section>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {kind === "client"
                ? "Revenue"
                : kind === "supplier"
                  ? "Spend"
                  : "Monthly payout"}
            </p>
            {kind === "client" ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
                <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    Total Revenue
                  </p>
                  <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatHkd(money.total)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {formatHkd(money.baseline)} baseline + {formatHkd(money.billed)} invoiced
                  </p>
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
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    Overdue AR
                  </p>
                  <p
                    className={
                      "text-lg font-bold tabular-nums mt-0.5 " +
                      (money.overdueTotal > 0 ? "text-rose-600" : "text-slate-900")
                    }
                  >
                    {formatHkd(money.overdueTotal)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {money.overdueCount} late
                  </p>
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

          {/* Recent settlements */}
          {ledgerRows.length > 0 ? (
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
