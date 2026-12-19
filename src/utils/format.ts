/**
 * Formats an amount in Hong Kong dollars for display.
 *
 * The ledger stores plain numbers — this is the only place that decides
 * how a sum is shown to the founder.
 */
export const formatHkd = (amount: number): string =>
  `$${amount.toLocaleString("en-US")}`;

/**
 * Returns a URL only when it is an http(s) link, so a rendered anchor can
 * never run script through a `javascript:` value.
 */
export const safeExternalUrl = (raw?: string): string | undefined => {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
};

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