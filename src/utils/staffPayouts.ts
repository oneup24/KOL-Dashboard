import type { StaffPayoutBreakdown } from "@/types";
import { formatHkd } from "@/utils/format";

/**
 * The arithmetic behind an itemised staff payout.
 *
 * Every figure in a breakdown is a MANUAL operational value the founder or
 * the CPA entered. This module adds up what they entered and does nothing
 * else: there is no contribution rate, no statutory cap, no continuous
 * contract day count and no average-daily-wage formula anywhere in here.
 * The statutory position is verified outside LegionOne, in Xero and by the
 * CPA.
 */

/** Gross pay — every earning line added up. */
export const grossPayoutFromBreakdown = (breakdown: StaffPayoutBreakdown): number =>
  breakdown.baseSalaryHkd +
  (breakdown.commissionHkd ?? 0) +
  (breakdown.travelAllowanceHkd ?? 0) +
  (breakdown.pettyCashHkd ?? 0);

/**
 * What the employee actually receives: gross less the recorded employee
 * contribution.
 */
export const netPayoutFromBreakdown = (breakdown: StaffPayoutBreakdown): number =>
  Math.max(0, grossPayoutFromBreakdown(breakdown) - (breakdown.mpfEmployeeHkd ?? 0));

/** What the business costs: gross plus the recorded employer contribution. */
export const totalCompanyCostFromBreakdown = (breakdown: StaffPayoutBreakdown): number =>
  grossPayoutFromBreakdown(breakdown) + (breakdown.mpfEmployerHkd ?? 0);

/**
 * One readable line for a ledger description or a document preview.
 *
 * e.g. "Base $24,000 + Commission $4,500 + Travel $1,500 + Petty Cash $2,500 − Emp MPF $1,200"
 */
export const breakdownSummary = (breakdown: StaffPayoutBreakdown): string => {
  const parts: string[] = [`Base ${formatHkd(breakdown.baseSalaryHkd)}`];
  if (breakdown.commissionHkd) {
    parts.push(`Commission ${formatHkd(breakdown.commissionHkd)}`);
  }
  if (breakdown.travelAllowanceHkd) {
    parts.push(`Travel ${formatHkd(breakdown.travelAllowanceHkd)}`);
  }
  if (breakdown.pettyCashHkd) {
    parts.push(`Petty Cash ${formatHkd(breakdown.pettyCashHkd)}`);
  }
  if (breakdown.mpfEmployeeHkd) {
    parts.push(`− Emp MPF ${formatHkd(breakdown.mpfEmployeeHkd)}`);
  }
  return parts.join(" + ").replace(/\+ −/g, "−");
};

/**
 * Display-only tenure, e.g. "2y 6m".
 *
 * A calendar reading for the staff profile. It is NOT a continuous-contract
 * calculation and carries no statutory meaning of any kind.
 */
export const tenureFromHireDate = (hireDate?: string, today?: string): string => {
  if (!hireDate) return "—";
  const start = Date.parse(`${hireDate}T00:00:00Z`);
  const end = today ? Date.parse(`${today}T00:00:00Z`) : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "—";
  const days = Math.max(0, (end - start) / 86_400_000);
  const totalMonths = Math.floor(days / 30.4375);
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  if (years === 0) return `${months}m`;
  if (months === 0) return `${years}y`;
  return `${years}y ${months}m`;
};

/**
 * The last four characters of a payout account reference and nothing else.
 *
 * A payslip is a document people forward, so the full number never appears
 * on it.
 */
export const maskedAccountRef = (accountRef?: string): string => {
  // Keep only the digits and letters, so a formatted bank number does not
  // leak its separators into the last four.
  const cleaned = (accountRef ?? "").replace(/[^A-Za-z0-9]/g, "");
  if (!cleaned) return "—";
  if (cleaned.length <= 4) return `••••${cleaned}`;
  return `••••${cleaned.slice(-4)}`;
};
