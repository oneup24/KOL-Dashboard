import { useEffect, useMemo, useState } from "react";
import { Printer, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { formatDay, formatHkd } from "@/utils/format";
import {
  grossPayoutFromBreakdown,
  maskedAccountRef,
  netPayoutFromBreakdown,
  totalCompanyCostFromBreakdown,
} from "@/utils/staffPayouts";
import type { CrmEntity } from "@/types";

interface PayslipPrintModalProps {
  entity: CrmEntity;
  /** The pay period to show, e.g. "2026-12". */
  month: string;
  onClose: () => void;
}

/**
 * The payslip a small Hong Kong business can hand its staff.
 *
 * This is an operational record the founder keeps for their own files and
 * for the CPA. Every figure on it is a manual value the boss or the CPA
 * entered — LegionOne does not calculate statutory payroll, and the payslip
 * says so at the foot.
 *
 * Printing is deliberately clean: only the payslip itself reaches the paper.
 */
const PayslipPrintModal = ({ entity, month, onClose }: PayslipPrintModalProps) => {
  const { workspaces, activeWorkspaceId } = useAuth();
  const [period, setPeriod] = useState<string>(month);

  // Escape closes the modal.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const company =
    workspaces.find((workspace) => workspace.id === activeWorkspaceId)?.name ?? "LegionOne";

  /** The last twelve pay periods, newest first. */
  const periods = useMemo(() => {
    const options: { id: string; label: string }[] = [];
    const now = new Date();
    for (let back = 0; back < 12; back += 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - back, 1);
      const id = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      options.push({
        id,
        label: date.toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
      });
    }
    return options;
  }, []);

  const periodLabel =
    periods.find((option) => option.id === period)?.label ??
    periods[0]?.label ??
    period;

  const breakdown = entity.staffPayoutBreakdown;
  const profile = entity.staffProfile;
  const gross = breakdown ? grossPayoutFromBreakdown(breakdown) : 0;
  const net = breakdown ? netPayoutFromBreakdown(breakdown) : 0;
  const companyCost = breakdown ? totalCompanyCostFromBreakdown(breakdown) : 0;
  const method = entity.payoutDetails?.method.replace("_", " ") ?? "Not set";

  const row = (label: string, value: string, strong?: boolean) => (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <span className={`text-sm ${strong ? "font-semibold text-slate-900" : "text-slate-600"}`}>
        {label}
      </span>
      <span
        className={`text-sm tabular-nums ${
          strong ? "font-bold text-slate-900" : "text-slate-700"
        }`}
      >
        {value}
      </span>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      {/* Only the payslip reaches the paper; the modal chrome does not. */}
      <style>{`
        @media print {
          @page { margin: 14mm; }
          body * { visibility: hidden !important; }
          [data-payslip-print], [data-payslip-print] * { visibility: visible !important; }
          [data-payslip-print] {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
          }
          [data-print-hide] { display: none !important; }
        }
      `}</style>

      <div className="bg-white rounded-xl shadow-xl print:shadow-none w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div
          data-print-hide
          className="flex items-start justify-between px-6 py-4 border-b border-slate-100"
        >
          <div>
            <h3 className="text-lg font-semibold text-slate-900">Payslip preview</h3>
            <p className="text-sm text-slate-500 mt-0.5">
              {entity.name} · {periodLabel}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:border-slate-400"
            >
              <Printer size={13} />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="text-slate-400 hover:text-slate-600"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-8 py-6">
          <div data-payslip-print className="text-slate-900">
            <div className="flex items-start justify-between gap-4 pb-4 border-b-2 border-slate-900">
              <div>
                <p className="text-lg font-bold tracking-tight">{company}</p>
                <p className="text-xs text-slate-600 mt-0.5">Operational payslip</p>
              </div>
              <div className="text-right">
                <p className="text-xs uppercase tracking-wider text-slate-500">Pay period</p>
                <p className="text-sm font-semibold text-slate-900">{periodLabel}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Ref {period}</p>
              </div>
            </div>

            <div
              data-print-hide
              className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
            >
              <label
                htmlFor="payslip-period"
                className="text-xs font-medium text-slate-600"
              >
                Pay period
              </label>
              <select
                id="payslip-period"
                value={period}
                onChange={(event) => setPeriod(event.target.value)}
                className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
              >
                {periods.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-x-8 gap-y-3">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-500">Employee</p>
                <p className="text-sm font-semibold text-slate-900">{entity.name}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-500">Role</p>
                <p className="text-sm font-semibold text-slate-900">
                  {profile?.roleTitle ?? "—"}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-500">Hire date</p>
                <p className="text-sm text-slate-800">
                  {profile?.hireDate ? formatDay(profile.hireDate) : "—"}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-500">
                  Payment method
                </p>
                <p className="text-sm text-slate-800 capitalize">
                  {method}
                  {entity.payoutDetails?.bankName ? ` · ${entity.payoutDetails.bankName}` : ""}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-500">Account</p>
                <p className="text-sm text-slate-800 font-mono">
                  {maskedAccountRef(entity.payoutDetails?.accountRef)}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-500">
                  Payslip reference
                </p>
                <p className="text-sm text-slate-800 font-mono">{entity.id}</p>
              </div>
            </div>

            <div className="mt-7">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 pb-1 border-b border-slate-300">
                Itemised earnings
              </p>
              <div className="divide-y divide-slate-100 mt-1">
                {row("Base Salary", formatHkd(breakdown?.baseSalaryHkd ?? 0))}
                {row("Commission", formatHkd(breakdown?.commissionHkd ?? 0))}
                {row("Travel Allowance", formatHkd(breakdown?.travelAllowanceHkd ?? 0))}
                {row(
                  "Petty Cash Reimbursement",
                  formatHkd(breakdown?.pettyCashHkd ?? 0),
                )}
                <div className="flex items-baseline justify-between gap-4 py-2 border-t border-slate-300">
                  <span className="text-sm font-semibold text-slate-900">Gross</span>
                  <span className="text-sm font-semibold text-slate-900 tabular-nums">
                    {formatHkd(gross)}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-6">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 pb-1 border-b border-slate-300">
                MPF contribution records
              </p>
              <div className="divide-y divide-slate-100 mt-1">
                {row(
                  "Employee MPF Record (deducted)",
                  formatHkd(breakdown?.mpfEmployeeHkd ?? 0),
                )}
                {row(
                  "Employer MPF Record (informational)",
                  formatHkd(breakdown?.mpfEmployerHkd ?? 0),
                )}
              </div>
            </div>

            <div className="mt-6 flex items-baseline justify-between gap-4 rounded-lg bg-slate-900 px-4 py-3">
              <span className="text-sm font-semibold text-white">Net Payable</span>
              <span className="text-xl font-bold text-white tabular-nums">{formatHkd(net)}</span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">
              Company cost including the employer record: {formatHkd(companyCost)}
            </p>

            <p className="mt-6 pt-3 border-t border-slate-200 text-[11px] leading-relaxed text-slate-500">
              Operational payslip record for taxation reference — statutory MPF &amp; IR56B filing
              verified by your CPA / Xero.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PayslipPrintModal;
