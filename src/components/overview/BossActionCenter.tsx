import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowUpRight,
  BadgeCheck,
  Boxes,
  CheckCircle2,
  Eye,
  MessageCircle,
  MessageCircleQuestion,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import AskQuestionDialog from "@/components/settlements/AskQuestionDialog";
import DisputeDialog from "@/components/settlements/DisputeDialog";
import DocumentPreviewDrawer from "@/components/settlements/DocumentPreviewDrawer";
import SectionCard from "@/components/shared/SectionCard";
import StatCard from "@/components/shared/StatCard";
import { useCommerce } from "@/context/CommerceContext";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import { isLowStock, totalStock } from "@/utils/commerceRules";
import { daysOverdue, isChasePaused, todayIso } from "@/utils/cashflow";
import { formatHkd } from "@/utils/format";
import type { KpiStat, ReviewQuestionReason } from "@/types";

/** Why a settlement went back to a colleague, in plain words. */
const QUESTION_REASONS: Record<ReviewQuestionReason, string> = {
  renegotiate_price: "Renegotiate final price",
  supporting_doc: "Extra supporting document required",
  other: "Other clarification",
};

/**
 * The first screen the boss opens.
 *
 * Everything on it is a decision or a number that changes one: what needs
 * approving, what is late, what is about to run out, and whether the books
 * are ahead. Nothing here is a vanity reach or an engagement rate — a number
 * that cannot be acted on does not belong on this screen.
 */
const BossActionCenter = () => {
  const { settlements, approveSettlement, resubmitSettlementForApproval, resolveDispute } =
    useSettlements();
  const { products } = useCommerce();
  const { getEntityById } = useCrmEntities();
  const [notice, setNotice] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [askId, setAskId] = useState<string | null>(null);
  const [disputeId, setDisputeId] = useState<string | null>(null);
  const today = todayIso();

  /** Drafts are the only records the boss can still change. */
  const drafts = useMemo(
    () => settlements.filter((record) => record.status === "draft"),
    [settlements],
  );

  /**
   * Records sent back for more detail.
   *
   * These are not waiting for the boss — somebody else has the answer, so
   * they get their own list rather than crowding the approval queue.
   */
  const needsInfo = useMemo(
    () => settlements.filter((record) => record.status === "needs_info"),
    [settlements],
  );

  const money = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const record of settlements) {
      if (record.direction === "in") totalIn += record.amountHkd;
      else totalOut += record.amountHkd;
    }
    return { totalIn, totalOut, net: totalIn - totalOut };
  }, [settlements]);

  const overdueInvoices = useMemo(
    () =>
      settlements
        .filter(
          (record) =>
            record.category === "client_invoice" &&
            record.direction === "in" &&
            record.status !== "paid" &&
            record.status !== "draft" &&
            daysOverdue(record, today) > 0,
        )
        .sort((left, right) => right.amountHkd - left.amountHkd),
    [settlements, today],
  );

  const overdueTotal = useMemo(
    () => overdueInvoices.reduce((sum, record) => sum + record.amountHkd, 0),
    [overdueInvoices],
  );

  const lowStock = useMemo(() => products.filter(isLowStock), [products]);

  /** The record behind the open preview, question or dispute. */
  const previewRecord = useMemo(
    () => settlements.find((record) => record.id === previewId) ?? null,
    [settlements, previewId],
  );
  const askRecord = useMemo(
    () => settlements.find((record) => record.id === askId) ?? null,
    [settlements, askId],
  );
  const disputeRecord = useMemo(
    () => settlements.find((record) => record.id === disputeId) ?? null,
    [settlements, disputeId],
  );

  const stats: KpiStat[] = useMemo(
    () => [
      {
        title: "Net Cashflow",
        value: formatHkd(money.net),
        change: "In " + formatHkd(money.totalIn) + " · Out " + formatHkd(money.totalOut),
        isPositive: money.net >= 0,
        icon: Wallet,
        color: money.net >= 0 ? "text-emerald-500" : "text-rose-500",
        bg: money.net >= 0 ? "bg-emerald-100" : "bg-rose-100",
      },
      {
        title: "Pending Your Approval",
        value: String(drafts.length),
        change:
          drafts.length === 0
            ? "Nothing waiting"
            : formatHkd(drafts.reduce((sum, record) => sum + record.amountHkd, 0)) + " to approve",
        isPositive: drafts.length === 0,
        icon: CheckCircle2,
        color: drafts.length === 0 ? "text-emerald-500" : "text-amber-500",
        bg: drafts.length === 0 ? "bg-emerald-100" : "bg-amber-100",
      },
      {
        title: "Overdue AR",
        value: formatHkd(overdueTotal),
        change: String(overdueInvoices.length) + " invoice(s) late",
        isPositive: overdueInvoices.length === 0,
        icon: AlertTriangle,
        color: overdueInvoices.length === 0 ? "text-emerald-500" : "text-rose-500",
        bg: overdueInvoices.length === 0 ? "bg-emerald-100" : "bg-rose-100",
      },
      {
        title: "Low-Stock SKUs",
        value: String(lowStock.length),
        change: lowStock.length === 0 ? "Stock healthy" : "Restock needed",
        isPositive: lowStock.length === 0,
        icon: Boxes,
        color: lowStock.length === 0 ? "text-emerald-500" : "text-rose-500",
        bg: lowStock.length === 0 ? "bg-emerald-100" : "bg-rose-100",
      },
    ],
    [money, drafts, overdueTotal, overdueInvoices.length, lowStock.length],
  );

  /** Chases an overdue invoice by WhatsApp, or copies the reminder if the
   *  client has no usable number on file. */
  const chase = async (recordId: string) => {
    const record = settlements.find((candidate) => candidate.id === recordId);
    if (!record) return;
    const client = getEntityById(record.entityId);
    const digits = (client?.whatsapp ?? "").replace(/[^\d]/g, "");
    if (digits.length >= 6) {
      window.open(
        `https://wa.me/${digits}?text=${encodeURIComponent(
          "Hi " +
            record.entityName +
            ", a friendly reminder about invoice " +
            record.id +
            " for " +
            formatHkd(record.amountHkd) +
            ".",
        )}`,
        "_blank",
        "noopener,noreferrer",
      );
      setNotice("WhatsApp opened for " + record.entityName + ".");
      return;
    }
    try {
      await navigator.clipboard.writeText(
        "Hi " +
          record.entityName +
          ", a friendly reminder about invoice " +
          record.id +
          " for " +
          formatHkd(record.amountHkd) +
          ".",
      );
      setNotice(
        "No WhatsApp number on file for " + record.entityName +
          " — the reminder was copied to your clipboard.",
      );
    } catch {
      setNotice("No WhatsApp number on file for " + record.entityName + ".");
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((stat) => (
          <StatCard key={stat.title} {...stat} />
        ))}
      </div>

      {notice ? (
        <p className="text-sm text-[#0066cc] bg-[#0066cc]/5 border border-[#0066cc]/20 rounded-lg px-3 py-2">
          {notice}
        </p>
      ) : null}

      <SectionCard
        title="Waiting for your approval"
        description="Records still in draft. Approving one moves it to approved, ready to lock."
      >
        {drafts.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nothing is waiting on you. Every record has been approved.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {drafts.map((record) => (
              <div
                key={record.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center gap-3"
              >
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-slate-900 truncate">{record.entityName}</p>
                  <p className="text-xs text-slate-500 truncate">{record.description}</p>
                </div>
                <p className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                  {record.direction === "in" ? "+" : "-"}
                  {formatHkd(record.amountHkd)}
                </p>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setPreviewId(record.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-white text-slate-600 text-xs font-medium rounded-lg hover:bg-slate-50"
                  >
                    <Eye size={13} />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setAskId(record.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-orange-200 bg-orange-50 text-orange-700 text-xs font-medium rounded-lg hover:bg-orange-100"
                  >
                    <MessageCircleQuestion size={13} />
                    Ask a Question
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      approveSettlement(record.id);
                      setNotice(record.id + " approved.");
                    }}
                    className="px-3 py-1.5 bg-[#0066cc] text-white text-xs font-medium rounded-lg hover:bg-[#0052a3] shrink-0"
                  >
                    Approve
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {needsInfo.length > 0 ? (
          <div className="mt-4 pt-4 border-t border-slate-100">
            <p className="text-xs font-semibold uppercase tracking-wider text-orange-600">
              Needs Info (Waiting Reply) · {needsInfo.length}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Sent back for more detail. The answer is not yours to wait on — chase the
              person who owes it.
            </p>
            <div className="divide-y divide-slate-100 mt-2">
              {needsInfo.map((record) => (
                <div
                  key={record.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-slate-900 truncate">{record.entityName}</p>
                    <p className="text-xs text-slate-500 truncate">
                      Asked of {record.reviewQuestion?.assignee ?? "someone"} ·{" "}
                      {record.reviewQuestion
                        ? QUESTION_REASONS[record.reviewQuestion.reason]
                        : "More detail needed"}
                    </p>
                    {record.reviewQuestion?.note ? (
                      <p className="text-xs text-slate-400 truncate mt-0.5">
                        {record.reviewQuestion.note}
                      </p>
                    ) : null}
                  </div>
                  <p className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                    {record.direction === "in" ? "+" : "-"}
                    {formatHkd(record.amountHkd)}
                  </p>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setPreviewId(record.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-white text-slate-600 text-xs font-medium rounded-lg hover:bg-slate-50"
                    >
                      <Eye size={13} />
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resubmitSettlementForApproval(record.id);
                        setNotice(
                          record.id +
                            " is back in Draft — it is waiting for your approval again.",
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-orange-200 bg-orange-50 text-orange-700 text-xs font-medium rounded-lg hover:bg-orange-100"
                    >
                      <BadgeCheck size={13} />
                      Mark Resolved
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </SectionCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SectionCard
          title="Overdue AR"
          description="Client invoices past their due date, largest first."
          action={
            <Link
              to="/settlements"
              className="text-xs font-medium text-[#0066cc] hover:underline"
            >
              Open the ledger
            </Link>
          }
        >
          {overdueInvoices.length === 0 ? (
            <p className="text-sm text-slate-500">
              Nothing is overdue. Every open invoice is still inside its due date.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {overdueInvoices.map((record) => {
                const disputed = record.dispute?.isDisputed === true;
                const paused = isChasePaused(record);
                return (
                  <div
                    key={record.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center gap-3"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-slate-900 truncate">{record.entityName}</p>
                        {disputed ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-rose-600 text-white">
                            <ShieldAlert size={10} />
                            Disputed
                          </span>
                        ) : null}
                        {record.penaltyRisk?.detected ? (
                          <button
                            type="button"
                            onClick={() => setPreviewId(record.id)}
                            title="Open the preview to draft a penalty adjustment"
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-amber-100 text-amber-800 border border-amber-200 hover:bg-amber-200"
                          >
                            <AlertTriangle size={10} />
                            Penalty Risk
                          </button>
                        ) : null}
                      </div>
                      <p className="text-xs text-slate-500">
                        {record.id} · {daysOverdue(record, today)}d overdue
                      </p>
                      {disputed && record.dispute ? (
                        <p className="text-xs text-rose-700 mt-0.5 truncate">
                          Follow-up: {record.dispute.owner} · {record.dispute.reason}
                        </p>
                      ) : null}
                    </div>
                    <p className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                      {formatHkd(record.amountHkd)}
                    </p>
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {paused ? (
                        <span className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-slate-100 text-slate-500 text-xs font-medium rounded-lg">
                          <MessageCircle size={13} />
                          Paused (Disputed)
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void chase(record.id)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-[#0066cc]/30 text-[#0066cc] text-xs font-medium rounded-lg hover:bg-[#0066cc]/5 shrink-0"
                        >
                          <MessageCircle size={13} />
                          WhatsApp chase
                        </button>
                      )}
                      {disputed ? (
                        <button
                          type="button"
                          onClick={() => {
                            resolveDispute(record.id);
                            setNotice(
                              "Dispute resolved on " +
                                record.id +
                                " — chasing can start again.",
                            );
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-rose-200 bg-rose-50 text-rose-700 text-xs font-medium rounded-lg hover:bg-rose-100 shrink-0"
                        >
                          <BadgeCheck size={13} />
                          Resolve
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setDisputeId(record.id)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-rose-200 bg-white text-rose-700 text-xs font-medium rounded-lg hover:bg-rose-50 shrink-0"
                        >
                          <ShieldAlert size={13} />
                          Flag Dispute
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Low stock"
          description="SKUs at or below their reorder threshold."
          action={
            <Link to="/commerce" className="text-xs font-medium text-[#0066cc] hover:underline">
              Open Commerce
            </Link>
          }
        >
          {lowStock.length === 0 ? (
            <p className="text-sm text-slate-500">
              Every active SKU is above its reorder threshold.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {lowStock.map((product) => (
                <div
                  key={product.sku}
                  className="py-3 flex flex-col sm:flex-row sm:items-center gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-slate-900 truncate">{product.sku}</p>
                    <p className="text-xs text-slate-500 truncate">{product.name}</p>
                  </div>
                  <p className="text-xs text-slate-500 tabular-nums shrink-0">
                    {totalStock(product)} on hand · threshold {product.reorderThreshold}
                  </p>
                  <ArrowUpRight size={15} className="text-amber-500 shrink-0" />
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {previewRecord ? (
        <DocumentPreviewDrawer
          settlement={previewRecord}
          onClose={() => setPreviewId(null)}
        />
      ) : null}

      {askRecord ? (
        <AskQuestionDialog settlement={askRecord} onClose={() => setAskId(null)} />
      ) : null}

      {disputeRecord ? (
        <DisputeDialog settlement={disputeRecord} onClose={() => setDisputeId(null)} />
      ) : null}
    </div>
  );
};

export default BossActionCenter;
