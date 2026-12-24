import type { Kol, KolPostRecord } from "@/types";

/** Mean post ER across the posts that report one, rounded to 1 decimal. */
export const averagePostEr = (posts: KolPostRecord[]): number => {
  const values = posts
    .map((post) => post.metrics?.er)
    .filter((er): er is number => typeof er === "number" && Number.isFinite(er));
  if (values.length === 0) return 0;
  const mean = values.reduce((sum, er) => sum + er, 0) / values.length;
  return Math.round(mean * 10) / 10;
};

/**
 * The ER a KOL screen should show: the live mean of logged post ERs when any
 * post carries one, otherwise the stored profile ER.
 */
export const displayKolEr = (kol: Kol): number => {
  const hasPostEr = kol.posts.some(
    (post) => typeof post.metrics?.er === "number" && Number.isFinite(post.metrics.er),
  );
  return hasPostEr ? averagePostEr(kol.posts) : kol.er;
};
