import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { normaliseHandle, seedKols } from "@/data/seedKols";
import { useSheets } from "@/context/SheetsContext";
import { isSupabaseConfigured } from "@/lib/supabase";
import { createWorkspaceRepo } from "@/services/supabaseRepo";
import { reportSyncIssue, useActiveWorkspaceId } from "@/lib/workspaceStore";
import { averagePostEr } from "@/utils/kolMetrics";
import { formatRateCard } from "@/utils/format";
import type {
  Kol,
  KolPostRecord,
  KolReliability,
  KolSource,
  KolStats,
  KolStatus,
  KolTier,
  Platform,
} from "@/types";

export interface NewKolInput {
  name: string;
  handle: string;
  platform: Platform;
  followers: number;
  whatsapp: string;
  email: string;
  platforms?: Platform[];
  primaryPlatform?: Platform;
  er?: number;
  igHandle?: string;
  niches?: string[];
  region?: string;
  tier?: KolTier;
  rateCard?: string;
  source?: KolSource;
  status?: KolStatus;
  rating?: number;
  tags?: string[];
  notes?: string;
  avatar?: string;
  profileUrl?: string;
  shippingAddress?: string;
  lists?: string[];
  reliability?: KolReliability;
  lastSyncedAt?: string;
}

interface KolContextValue {
  kols: Kol[];
  addKol: (input: NewKolInput) => Kol;
  updateKol: (id: number, partial: Partial<Kol>) => void;
  removeKol: (id: number) => void;
  /** Deletes a KOL and persists the deletion. */
  deleteKol: (id: number) => void;
  findByHandle: (handle: string) => Kol | undefined;
  getById: (id: number) => Kol | undefined;
  addPost: (kolId: number, post: KolPostRecord) => void;
  getKolStats: (kolId: number) => KolStats;
  touchLastContacted: (kolId: number) => void;
}

const KolContext = createContext<KolContextValue | null>(null);

const DEFAULT_AVATAR = "";
const STORAGE_KEY = "legionone_kols_v1";

const nextKolId = (existing: Kol[]): number =>
  existing.length === 0 ? 1 : Math.max(...existing.map((k) => k.id)) + 1;

const normalizeStoredKol = (raw: unknown): Kol | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const kol = raw as Partial<Kol>;
  if (
    typeof kol.id !== "number" ||
    !Number.isFinite(kol.id) ||
    typeof kol.name !== "string" ||
    typeof kol.handle !== "string"
  ) {
    return null;
  }
  const primaryPlatform = kol.primaryPlatform ?? "Instagram";
  return {
    ...(kol as Kol),
    id: kol.id,
    name: kol.name,
    handle: kol.handle,
    platforms:
      Array.isArray(kol.platforms) && kol.platforms.length > 0
        ? kol.platforms
        : [primaryPlatform],
    primaryPlatform,
    followers:
      typeof kol.followers === "number" && Number.isFinite(kol.followers)
        ? kol.followers
        : 0,
    er: typeof kol.er === "number" && Number.isFinite(kol.er) ? kol.er : 0,
    whatsapp: typeof kol.whatsapp === "string" ? kol.whatsapp : "",
    email: typeof kol.email === "string" ? kol.email : "",
    niches: Array.isArray(kol.niches) ? kol.niches : [],
    region: typeof kol.region === "string" ? kol.region : "HK",
    tier: (kol.tier ?? "Micro") as KolTier,
    rateCard:
      typeof kol.rateCard === "string" && kol.rateCard.trim()
        ? formatRateCard(kol.rateCard)
        : "HK$0",
    source: kol.source ?? "inbound",
    status: kol.status ?? "active",
    rating: typeof kol.rating === "number" && Number.isFinite(kol.rating) ? kol.rating : 0,
    tags: Array.isArray(kol.tags) ? kol.tags : [],
    dateAdded:
      typeof kol.dateAdded === "string" ? kol.dateAdded : new Date().toISOString(),
    posts: Array.isArray(kol.posts) ? kol.posts : [],
    avatar: typeof kol.avatar === "string" ? kol.avatar : "",
  };
};

/** Reads locally stored KOLs, falling back to the seed when nothing is stored. */
const loadKols = (): Kol[] => {
  if (typeof window === "undefined") return seedKols;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return seedKols;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return seedKols;
    return parsed
      .map(normalizeStoredKol)
      .filter((kol): kol is Kol => kol !== null);
  } catch {
    return seedKols;
  }
};

/** The most recent `postDate` across the given posts (ISO strings sort lexically). */
const latestPostDate = (posts: KolPostRecord[]): string | undefined =>
  posts.reduce<string | undefined>(
    (latest, post) => (!latest || post.postDate > latest ? post.postDate : latest),
    undefined,
  );

export const KolProvider = ({ children }: { children: ReactNode }) => {
  // In multi-tenant mode the workspace database holds the records — the
  // demo seed is never shown.
  const [kols, setKols] = useState<Kol[]>(isSupabaseConfigured ? [] : loadKols);
  // Guards against two records being created in the same tick, where the
  // state update has not been flushed yet.
  const assignedIds = useRef<Set<number>>(new Set());
  const { snapshot, push, remove: removeRemote } = useSheets();
  const hydrated = useRef(false);
  const activeWorkspaceId = useActiveWorkspaceId();
  const repo = useMemo(
    () =>
      isSupabaseConfigured && activeWorkspaceId
        ? createWorkspaceRepo(activeWorkspaceId)
        : null,
    [activeWorkspaceId],
  );

  // Persist every KOL change in local mode only; Supabase is the system of
  // record in multi-tenant mode.
  useEffect(() => {
    if (isSupabaseConfigured || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(kols));
    } catch {
      /* storage full or blocked — the session still works in memory */
    }
  }, [kols]);

  // Seed from the sheet once, the first time a snapshot arrives. Later
  // refreshes do not clobber local edits — the sheet is the write target,
  // not a live read loop.
  useEffect(() => {
    if (hydrated.current || !snapshot) return;
    if (snapshot.kols.length > 0) setKols(snapshot.kols);
    hydrated.current = true;
  }, [snapshot]);

  // Hydrate from the workspace database. The local mode keeps using the
  // sheet and the seed records.
  useEffect(() => {
    if (!repo) {
      if (isSupabaseConfigured) setKols([]);
      return;
    }
    let cancelled = false;
    void repo
      .loadKols()
      .then((rows) => {
        if (!cancelled) setKols(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        reportSyncIssue(
          "kols",
          err instanceof Error ? err.message : "Could not load the KOL records.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  const addKol = useCallback(
    (input: NewKolInput): Kol => {
      const handle = normaliseHandle(input.handle);
      let id = nextKolId(kols);
      while (assignedIds.current.has(id) || kols.some((k) => k.id === id)) id += 1;
      assignedIds.current.add(id);

      const created: Kol = {
        id,
        name: input.name.trim(),
        handle,
        platforms: input.platforms && input.platforms.length > 0 ? input.platforms : [input.platform],
        primaryPlatform: input.primaryPlatform ?? input.platform,
        followers: input.followers,
        er: input.er ?? 0,
        whatsapp: input.whatsapp.trim(),
        email: input.email.trim(),
        igHandle: input.igHandle,
        niches: input.niches ?? [],
        region: input.region?.trim() ?? "HK",
        tier: input.tier ?? "Micro",
        rateCard: formatRateCard(input.rateCard ?? ""),
        source: input.source ?? "inbound",
        status: input.status ?? "active",
        rating: input.rating ?? 0,
        tags: input.tags ?? [],
        notes: input.notes,
        dateAdded: new Date().toISOString(),
        posts: [],
        avatar: input.avatar?.trim() || DEFAULT_AVATAR,
        profileUrl: input.profileUrl?.trim() || undefined,
        shippingAddress: input.shippingAddress?.trim() || undefined,
        lists: input.lists && input.lists.length > 0 ? input.lists : undefined,
        reliability: input.reliability,
        lastSyncedAt: input.lastSyncedAt,
      };

      setKols((prev) => [...prev, created]);
      push("kols", created);
      if (repo) {
        void repo.saveKol(created).catch((err: unknown) => {
          reportSyncIssue(
            "kols",
            err instanceof Error ? err.message : "Could not save the KOL.",
          );
        });
      }
      return created;
    },
    [kols, push, repo],
  );

  const updateKol = useCallback(
    (id: number, partial: Partial<Kol>) => {
      const normalized: Partial<Kol> = { ...partial };
      if (typeof normalized.handle === "string") {
        normalized.handle = normaliseHandle(normalized.handle);
      }
      if (typeof normalized.rateCard === "string") {
        normalized.rateCard = formatRateCard(normalized.rateCard);
      }
      setKols((prev) =>
        prev.map((k) => (k.id === id ? { ...k, ...normalized } : k)),
      );
      const current = kols.find((k) => k.id === id);
      if (current) {
        const merged: Kol = { ...current, ...normalized };
        push("kols", merged);
        if (repo) {
          void repo.saveKol(merged).catch((err: unknown) => {
            reportSyncIssue(
              "kols",
              err instanceof Error ? err.message : "Could not save the KOL.",
            );
          });
        }
      }
    },
    [kols, push, repo],
  );

  const deleteKol = useCallback(
    (id: number) => {
      setKols((prev) => prev.filter((k) => k.id !== id));
      removeRemote("kols", id);
      if (repo) {
        void repo.deleteKol(id).catch((err: unknown) => {
          reportSyncIssue(
            "kols",
            err instanceof Error ? err.message : "Could not remove the KOL.",
          );
        });
      }
    },
    [removeRemote, repo],
  );
  const removeKol = deleteKol;

  const findByHandle = useCallback(
    (handle: string): Kol | undefined => {
      const target = normaliseHandle(handle);
      if (!target) return undefined;
      return kols.find((k) => k.handle === target);
    },
    [kols],
  );

  const getById = useCallback(
    (id: number): Kol | undefined => kols.find((k) => k.id === id),
    [kols],
  );

  /**
   * Stores the whole post record — `postType`, `variantId` and the metrics
   * bag all ride along untouched.
   */
  const addPost = useCallback(
    (kolId: number, post: KolPostRecord) => {
      setKols((prev) =>
        prev.map((k) => (k.id === kolId ? { ...k, posts: [post, ...k.posts] } : k)),
      );
      const current = kols.find((k) => k.id === kolId);
      if (current) {
        const merged: Kol = { ...current, posts: [post, ...current.posts] };
        push("kols", merged);
        if (repo) {
          void repo.saveKol(merged).catch((err: unknown) => {
            reportSyncIssue(
              "kols",
              err instanceof Error ? err.message : "Could not save the post.",
            );
          });
        }
      }
    },
    [kols, push, repo],
  );

  /**
   * CRM rollup for one creator — how many campaigns they have worked on,
   * how much content is live and their average engagement rate.
   */
  const getKolStats = useCallback(
    (kolId: number): KolStats => {
      const posts = kols.find((k) => k.id === kolId)?.posts ?? [];
      return {
        campaigns: new Set(posts.map((p) => p.campaignId)).size,
        postsLive: posts.length,
        avgER: averagePostEr(posts),
        lastPostDate: latestPostDate(posts),
      };
    },
    [kols],
  );

  const touchLastContacted = useCallback(
    (kolId: number) => {
      const now = new Date().toISOString();
      setKols((prev) =>
        prev.map((k) => (k.id === kolId ? { ...k, lastContactedAt: now } : k)),
      );
      const current = kols.find((k) => k.id === kolId);
      if (current) {
        const merged: Kol = { ...current, lastContactedAt: now };
        push("kols", merged);
        if (repo) {
          void repo.saveKol(merged).catch((err: unknown) => {
            reportSyncIssue(
              "kols",
              err instanceof Error ? err.message : "Could not save the KOL.",
            );
          });
        }
      }
    },
    [kols, push, repo],
  );

  const value = useMemo(
    () => ({
      kols,
      addKol,
      updateKol,
      removeKol,
      deleteKol,
      findByHandle,
      getById,
      addPost,
      getKolStats,
      touchLastContacted,
    }),
    [
      kols,
      addKol,
      updateKol,
      deleteKol,
      removeKol,
      findByHandle,
      getById,
      addPost,
      getKolStats,
      touchLastContacted,
    ],
  );

  return <KolContext.Provider value={value}>{children}</KolContext.Provider>;
};

export const useKol = (): KolContextValue => {
  const ctx = useContext(KolContext);
  if (!ctx) {
    throw new Error("useKol must be used within a KolProvider");
  }
  return ctx;
};
