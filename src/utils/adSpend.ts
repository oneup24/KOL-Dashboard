/**
 * Ad spend rollup rules shared by the tracker panel and the Boss Overview.
 *
 * A parent row with children is a container: its displayed spend and revenue
 * are the sum of its children, and the parent's own stored numbers are ignored
 * so nothing is ever double-counted. A row with no children counts itself.
 */
import type { MarketingAdRow } from "@/types";

export interface AdSpendTotals {
  spendHkd: number;
  revenueHkd: number;
}

/** The direct child sub-rows of a parent row. */
export const adChildRows = (
  rows: MarketingAdRow[],
  parentId: string,
): MarketingAdRow[] => rows.filter((row) => row.parentId === parentId);

/** What one row contributes: its children's sum when it has children, else itself. */
export const adRowTotals = (
  row: MarketingAdRow,
  children: MarketingAdRow[],
): AdSpendTotals => {
  if (children.length === 0) {
    return { spendHkd: row.spendHkd, revenueHkd: row.revenueHkd };
  }
  return children.reduce<AdSpendTotals>(
    (sum, child) => ({
      spendHkd: sum.spendHkd + child.spendHkd,
      revenueHkd: sum.revenueHkd + child.revenueHkd,
    }),
    { spendHkd: 0, revenueHkd: 0 },
  );
};

/**
 * The rows that actually carry money: every row that is not a parent of
 * another row. A parent with children is a container and contributes nothing
 * itself, so its own stored figures can never be double-counted.
 */
export const leafAdRows = (rows: MarketingAdRow[]): MarketingAdRow[] => {
  const parentIds = new Set<string>();
  for (const row of rows) {
    if (row.parentId) parentIds.add(row.parentId);
  }
  return rows.filter((row) => !parentIds.has(row.id));
};

/**
 * Totals across every row, counting leaf rows once.
 *
 * Equivalent to rolling each top-level row up and summing the results, but
 * kept flat so an out-of-order row list still produces the same number.
 */
export const adSpendTotals = (rows: MarketingAdRow[]): AdSpendTotals => {
  let spendHkd = 0;
  let revenueHkd = 0;
  for (const row of leafAdRows(rows)) {
    spendHkd += row.spendHkd;
    revenueHkd += row.revenueHkd;
  }
  return { spendHkd, revenueHkd };
};

/** Top-level rows first, ordered by period then creation time. */
export const topLevelAdRows = (rows: MarketingAdRow[]): MarketingAdRow[] =>
  rows
    .filter((row) => row.parentId === undefined)
    .slice()
    .sort((left, right) => {
      if (left.period !== right.period) return right.period.localeCompare(left.period);
      return left.createdAt.localeCompare(right.createdAt);
    });

/** "3.20×" for revenue / spend, or "—" when nothing was spent. */
export const formatRoas = (revenueHkd: number, spendHkd: number): string =>
  spendHkd > 0 ? (revenueHkd / spendHkd).toFixed(2) + "×" : "—";

/**
 * Net ROI: ((Revenue − Spend) ÷ Spend) × 100, with an explicit sign.
 *
 * A 5× ROAS is a +400% Net ROI — never 500%. Returns "—" when nothing was
 * spent, because a return on zero spend is undefined.
 */
export const formatRoiPct = (revenueHkd: number, spendHkd: number): string => {
  if (!(spendHkd > 0)) return "—";
  const pct = Math.round(((revenueHkd - spendHkd) / spendHkd) * 100);
  return (pct > 0 ? "+" : "") + pct + "%";
};
