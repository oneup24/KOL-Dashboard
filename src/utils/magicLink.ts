/**
 * The one place a KOL magic link is assembled.
 *
 * The app runs on a HashRouter and is served from a base path
 * (/KOL-Dashboard/ on GitHub Pages), so the link has to keep the pathname
 * and put the route after the hash — building it from `origin` alone would
 * drop both.
 */
export const magicConfirmUrl = (token: string): string => {
  const trimmed = token.trim();
  if (!trimmed) return "";
  if (typeof window === "undefined") return "";
  const { origin, pathname } = window.location;
  return origin + pathname + "#/confirm/" + encodeURIComponent(trimmed);
};
