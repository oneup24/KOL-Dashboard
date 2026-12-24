/** True when a free-text money/follower input contains a negative number. */
export const hasNegativeNumber = (raw: string): boolean => {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  // Strip currency markers first so "$-100", "-$100" and "-HK$100" all match,
  // while a hyphen inside a range like "1,000-2,000" (preceded by a digit) does not.
  const withoutCurrency = trimmed.replace(/HK\$|HKD|\$/gi, "");
  return /(^|[^0-9.,])-\s*\d/.test(withoutCurrency);
};

/** Parses an optional non-negative numeric input; returns an error for negatives/garbage. */
export const validateNonNegativeNumberInput = (
  raw: string,
  label: string,
): { value: number | undefined; error?: string } => {
  const trimmed = raw.trim();
  if (!trimmed) return { value: undefined };
  if (hasNegativeNumber(trimmed)) {
    return { value: undefined, error: label + " cannot be negative." };
  }
  const value = Number(trimmed.replace(/,/g, ""));
  if (!Number.isFinite(value)) {
    return { value: undefined, error: label + " must be a number." };
  }
  if (value < 0) {
    return { value: undefined, error: label + " cannot be negative." };
  }
  return { value };
};

/** Validates a free-text rate card like "HK$1,200" or "1,200/post". */
export const validateRateCardInput = (raw: string): string | undefined => {
  if (hasNegativeNumber(raw)) return "Rate card cannot be negative.";
  return undefined;
};
