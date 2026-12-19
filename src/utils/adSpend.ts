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
 * Totals across every row, counting leaf rows once.
 *
 * Equivalent to rolling each top-level row up and summing the results, but
 * kept flat so an out-of-order row list still produces the same number.
 */
export const adSpendTotals = (rows: MarketingAdRow[]): AdSpendTotals => {
  const parentIds = new Set<string>();
  for (const row of rows) {
    if (row.parentId) parentIds.add(row.parentId);
  }
  let spendHkd = 0;
  let revenueHkd = 0;
  for (const row of rows) {
    if (parentIds.has(row.id)) continue;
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

/** "120%" for income / cost, or "—" when nothing was spent. */
export const formatRoiPct = (incomeHkd: number, costHkd: number): string =>
  costHkd > 0 ? Math.round((incomeHkd / costHkd) * 100) + "%" : "—";
