import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  ExternalLink,
  FileText,
  Loader2,
  MessageCircleQuestion,
  ShieldAlert,
  X,
} from "lucide-react";
import SettlementStatusBadge from "@/components/shared/SettlementStatusBadge";
import { useSettlements } from "@/context/SettlementsContext";
import { formatDay, formatHkd } from "@/utils/format";
import { grossPayoutFromBreakdown, netPayoutFromBreakdown } from "@/utils/staffPayouts";
import type { SettlementRecord } from "@/types";

interface DocumentPreviewDrawerProps {
  settlement: SettlementRecord;
  onClose: () => void;
}

/**
 * The document behind a settlement.
 *
 * The boss approves money, not a line in a list, so before pressing Approve
 * this shows what is being paid for, on what terms, and whether anything
 * about it is wrong — a dispute, a penalty risk, or a question still waiting
 * for an answer.
 *
 * Nothing here changes a record on its own. The one exception is the penalty
 * adjustment, and even that only raises a DRAFT for the boss to approve.
 */
const DocumentPreviewDrawer = ({ settlement, onClose }: DocumentPreviewDrawerProps) => {
  const { draftPenaltyAdjustment, resolveDispute, resubmitSettlementForApproval } =
    useSettlements();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Escape closes the drawer.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const preview = settlement.documentPreview;
  const penalty = settlement.penaltyRisk;
  const dispute = settlement.dispute;
  const question = settlement.reviewQuestion;

  const handleDraftPenalty = async () => {
    setBusy(true);
    try {
      const draft = await draftPenaltyAdjustment(settlement.id);
      if (draft) {
        setNotice(
          "Penalty adjustment " +
            draft.id +
            " drafted for approval — the original invoice was not changed.",
        );
      } else {
        setNotice("There is no penalty risk to draft on this record.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResolveDispute = () => {
    resolveDispute(settlement.id);
    setNotice("Dispute resolved. Chasing can start again.");
  };

  const handleResolveQuestion = () => {
    resubmitSettlementForApproval(settlement.id);
    setNotice("Answer received — the record is back in Draft for approval.");
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close preview"
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
      />

      <aside className="relative w-full sm:max-w-lg h-full bg-white shadow-2xl flex flex-col">
        <div className="flex items-start justify-between px-5 py-4 border-b border-slate-200/80">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-slate-500">Preview</span>
              <SettlementStatusBadge status={settlement.status} />
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mt-1 truncate">
              {settlement.entityName}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{settlement.id}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-slate-400 hover:text-slate-600 shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Amount
              </p>
              <p className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                {settlement.direction === "in" ? "+" : "-"}
                {formatHkd(settlement.amountHkd)}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Due date
              </p>
              <p className="text-sm font-semibold text-slate-900 mt-0.5">
                {formatDay(settlement.dueDate)}
              </p>
            </div>
          </div>

          <div>
            <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              Category
            </p>
            <p className="text-sm text-slate-800 mt-1">
              {settlement.category.replace(/_/g, " ")}
            </p>
          </div>

          {settlement.paymentTerms ? (
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Payment terms
              </p>
              <p className="text-sm text-slate-800 mt-1">{settlement.paymentTerms}</p>
            </div>
          ) : null}

          {/*
            A staff payout carries its own line items, so the boss can see
            every part of the number before approving it rather than one
            lump sum. The figures are manual operational records — nothing
            here is a statutory calculation.
          */}
          {settlement.itemisedBreakdown ? (
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Itemised breakdown
              </p>
              <div className="mt-1 rounded-lg border border-slate-200/80 px-3 py-2">
                <div className="divide-y divide-slate-100">
                  {(
                    [
                      ["Base Salary", settlement.itemisedBreakdown.baseSalaryHkd],
                      ["Commission", settlement.itemisedBreakdown.commissionHkd ?? 0],
                      [
                        "Travel Allowance",
                        settlement.itemisedBreakdown.travelAllowanceHkd ?? 0,
                      ],
                      ["Petty Cash", settlement.itemisedBreakdown.pettyCashHkd ?? 0],
                    ] as [string, number][]
                  ).map(([label, value]) => (
                    <div key={label} className="flex items-baseline justify-between gap-3 py-1">
                      <span className="text-xs text-slate-600">{label}</span>
                      <span className="text-xs font-medium text-slate-800 tabular-nums">
                        {formatHkd(value)}
                      </span>
                    </div>
                  ))}
                  <div className="flex items-baseline justify-between gap-3 py-1.5">
                    <span className="text-xs font-semibold text-slate-900">Gross</span>
                    <span className="text-xs font-semibold text-slate-900 tabular-nums">
                      {formatHkd(grossPayoutFromBreakdown(settlement.itemisedBreakdown))}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-3 py-1">
                    <span className="text-xs text-slate-600">Employee MPF record</span>
                    <span className="text-xs font-medium text-slate-800 tabular-nums">
                      −{formatHkd(settlement.itemisedBreakdown.mpfEmployeeHkd ?? 0)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-3 pt-1.5 mt-0.5 border-t border-slate-200">
                    <span className="text-xs font-semibold text-slate-900">Net payable</span>
                    <span className="text-sm font-bold text-slate-900 tabular-nums">
                      {formatHkd(netPayoutFromBreakdown(settlement.itemisedBreakdown))}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          <div>
            <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              {preview ? "Document" : "Summary"}
            </p>
            {preview ? (
              <div className="mt-1 rounded-lg border border-slate-200/80 p-3">
                <div className="flex items-start gap-2">
                  <FileText size={15} className="text-slate-400 mt-0.5 flex-shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900">{preview.title}</p>
                    <p className="text-xs text-slate-500 mt-0.5 font-mono">{preview.refCode}</p>
                  </div>
                </div>
                <p className="text-sm text-slate-700 mt-2">{preview.lineSummary}</p>
                {preview.terms ? (
                  <p className="text-xs text-slate-500 mt-2">{preview.terms}</p>
                ) : null}
                {preview.externalUrl ? (
                  <a
                    href={preview.externalUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1.5 mt-2 text-xs font-medium text-[#0066cc] hover:underline"
                  >
                    <ExternalLink size={12} />
                    Open the document
                  </a>
                ) : null}
              </div>
            ) : (
              <div className="mt-1 rounded-lg border border-slate-200/80 p-3">
                <p className="text-sm text-slate-700">{settlement.description}</p>
                {settlement.notes ? (
                  <p className="text-xs text-slate-500 mt-2">{settlement.notes}</p>
                ) : null}
                <p className="text-xs text-slate-400 mt-2">
                  No document is attached to this record.
                </p>
              </div>
            )}
          </div>

          {penalty?.detected ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <div className="flex items-start gap-2">
                <AlertTriangle size={16} className="text-amber-600 mt-0.5 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-amber-900">Penalty risk</p>
                  <p className="text-xs text-amber-800 mt-1">{penalty.summary}</p>
                  <p className="text-xs text-amber-700 mt-1 tabular-nums">
                    Suggested late fee: {formatHkd(penalty.suggestedFeeHkd)}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleDraftPenalty()}
                    disabled={busy}
                    className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0066cc] text-white text-xs font-medium rounded-lg hover:bg-[#0052a3] disabled:opacity-50"
                  >
                    {busy ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <BadgeCheck size={13} />
                    )}
                    Draft Penalty Adjustment
                  </button>
                  <p className="text-[11px] text-amber-700 mt-1.5">
                    This raises a draft for your approval. The invoice itself is not changed.
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          {dispute?.isDisputed ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
              <div className="flex items-start gap-2">
                <ShieldAlert size={16} className="text-rose-600 mt-0.5 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-rose-900">Disputed</p>
                  <p className="text-xs text-rose-800 mt-1">{dispute.reason}</p>
                  <p className="text-xs text-rose-700 mt-1">
                    Follow-up owner: {dispute.owner}
                  </p>
                  <button
                    type="button"
                    onClick={handleResolveDispute}
                    className="mt-2.5 px-3 py-1.5 bg-white border border-rose-200 text-rose-700 text-xs font-medium rounded-lg hover:bg-rose-100"
                  >
                    Resolve Dispute
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {question ? (
            <div className="rounded-lg border border-orange-200 bg-orange-50 p-3">
              <div className="flex items-start gap-2">
                <MessageCircleQuestion
                  size={16}
                  className="text-orange-600 mt-0.5 flex-shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-orange-900">
                    {question.resolvedAt ? "Question answered" : "Waiting on a reply"}
                  </p>
                  <p className="text-xs text-orange-800 mt-1">
                    Asked of {question.assignee} · {question.reason.replace(/_/g, " ")}
                  </p>
                  {question.note ? (
                    <p className="text-xs text-orange-800 mt-1">{question.note}</p>
                  ) : null}
                  {!question.resolvedAt ? (
                    <button
                      type="button"
                      onClick={handleResolveQuestion}
                      className="mt-2.5 px-3 py-1.5 bg-white border border-orange-200 text-orange-700 text-xs font-medium rounded-lg hover:bg-orange-100"
                    >
                      Mark Resolved → Back to Draft
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {notice ? (
            <p className="text-sm text-[#0066cc] bg-[#0066cc]/5 border border-[#0066cc]/20 rounded-lg px-3 py-2">
              {notice}
            </p>
          ) : null}
        </div>
      </aside>
    </div>
  );
};

export default DocumentPreviewDrawer;
