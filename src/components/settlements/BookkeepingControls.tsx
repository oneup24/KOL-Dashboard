import { useId, useMemo } from "react";
import { CalendarRange } from "lucide-react";
import {
  BOOKKEEPING_PERIODS,
  PNL_BASES,
  getPeriodRange,
  type BookkeepingPeriod,
  type PnlBasis,
} from "@/utils/bookkeeping";

interface BookkeepingControlsProps {
  period: BookkeepingPeriod;
  onPeriodChange: (period: BookkeepingPeriod) => void;
  basis: PnlBasis;
  onBasisChange: (basis: PnlBasis) => void;
}

const basisLabels: Record<PnlBasis, string> = {
  approved_plus: "Approved & Paid",
  paid_only: "Paid Only",
};

/**
 * Period + basis controls shared by the management P&L and export panels.
 *
 * Approved & Paid excludes draft and needs_info records; Paid Only is the
 * cash-basis view of records already marked paid.
 */
const BookkeepingControls = ({
  period,
  onPeriodChange,
  basis,
  onBasisChange,
}: BookkeepingControlsProps) => {
  const periodId = useId();
  const periodOptions = useMemo(
    () => BOOKKEEPING_PERIODS.map((id) => ({ id, label: getPeriodRange(id).label })),
    [],
  );

  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0 w-full lg:w-auto">
        <label
          htmlFor={periodId}
          className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
        >
          <CalendarRange size={13} /> Period
        </label>
        <select
          id={periodId}
          value={period}
          onChange={(event) => onPeriodChange(event.target.value as BookkeepingPeriod)}
          className="w-full sm:w-auto sm:min-w-[280px] max-w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-700 focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
        >
          {periodOptions.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <div className="min-w-0">
        <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5">
          Basis
        </p>
        <div
          role="group"
          aria-label="Basis"
          className="inline-flex flex-wrap gap-1 p-1 rounded-lg border border-slate-200 bg-slate-50 max-w-full"
        >
          {PNL_BASES.map((id) => {
            const active = basis === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => onBasisChange(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  active
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-white hover:text-slate-900"
                }`}
              >
                {basisLabels[id]}
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-slate-400 mt-1">
          {basis === "approved_plus"
            ? "Excludes Draft & Needs Info records."
            : "Cash basis — paid records only."}
        </p>
      </div>
    </div>
  );
};

export default BookkeepingControls;
