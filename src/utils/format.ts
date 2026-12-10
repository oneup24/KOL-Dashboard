/**
 * Formats an amount in Hong Kong dollars for display.
 *
 * The ledger stores plain numbers — this is the only place that decides
 * how a sum is shown to the founder.
 */
export const formatHkd = (amount: number): string =>
  `$${amount.toLocaleString("en-US")}`;

/**
 * Formats an ISO date as a short day, e.g. "10 Dec 2026".
 */
export const formatDay = (iso?: string): string => {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};