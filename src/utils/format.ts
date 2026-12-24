/**
 * Formats an amount in Hong Kong dollars for display.
 *
 * The ledger stores plain numbers — this is the only place that decides
 * how a sum is shown to the founder.
 */
export const formatHkd = (amount: number): string => {
  const abs = Math.abs(amount).toLocaleString("en-US");
  return amount < 0 ? `-HK$${abs}` : `HK$${abs}`;
};

/**
 * Normalises a KOL rate card for display in Hong Kong dollars.
 *
 * Existing records may carry "$1,200", a bare number or free text such as
 * "Per post"; the display always uses the unified HK$ prefix where a number
 * is present. Empty input becomes HK$0 so a new KOL never shows a blank cell.
 */
export const formatRateCard = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed) return "HK$0";
  if (/^HK\$/i.test(trimmed)) return "HK$" + trimmed.slice(3).trim();
  if (/^-?\s*\$/.test(trimmed)) {
    const negative = trimmed.startsWith("-");
    const rest = trimmed.replace(/^-\s*\$\s*/, "").trim();
    return (negative ? "-HK$" : "HK$") + rest;
  }
  if (/^\d[\d,]*(?:\.\d+)?$/.test(trimmed)) return "HK$" + trimmed;
  return trimmed;
};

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