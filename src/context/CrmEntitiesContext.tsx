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
import { useKol } from "@/context/KolContext";
import { seedEntities } from "@/data/seedEntities";
import { CRM_ENTITIES_KEY } from "@/lib/localData";
import { isSupabaseConfigured } from "@/lib/supabase";
import { createWorkspaceRepo } from "@/services/supabaseRepo";
import { reportSyncIssue, useActiveWorkspaceId } from "@/lib/workspaceStore";
import type {
  ClientStage,
  CrmContact,
  CrmEntity,
  CrmEntityType,
  PayoutDetails,
  StaffProfileDetails,
} from "@/types";

const STORAGE_KEY = CRM_ENTITIES_KEY;

/**
 * The entity types the depot stores itself. KOLs are not here — they live
 * in the `Kol` master records and are projected in read-only.
 */
export type StoredEntityType = Exclude<CrmEntityType, "kol">;

export interface NewCrmEntityInput {
  type: StoredEntityType;
  name: string;
  contactPerson?: string;
  whatsapp: string;
  email: string;
  status?: "active" | "inactive";
  clientStage?: ClientStage;
  contacts?: CrmContact[];
  tags?: string[];
  notes?: string;
  payoutDetails?: PayoutDetails;
  category?: string;
  folderUrl?: string;
  historicalAmountHkd?: number;
  staffProfile?: StaffProfileDetails;
}

interface CrmEntitiesContextValue {
  /** The entities the depot stores — clients, suppliers and staff. */
  entities: CrmEntity[];
  /** Every entity, with the KOL directory projected in as read-only rows. */
  allEntities: CrmEntity[];
  addEntity: (input: NewCrmEntityInput) => CrmEntity;
  updateEntity: (id: string, partial: Partial<CrmEntity>) => void;
  removeEntity: (id: string) => void;
  getByType: (type: CrmEntityType) => CrmEntity[];
  getEntityById: (id: string) => CrmEntity | undefined;
}

const CrmEntitiesContext = createContext<CrmEntitiesContextValue | null>(null);

/** Prefix per stored entity type — "ENT-CLI-001", "ENT-STF-002". */
const ID_PREFIX: Record<StoredEntityType, string> = {
  client: "ENT-CLI",
  supplier: "ENT-SUP",
  staff: "ENT-STF",
};

/**
 * Next free id for a type, e.g. "ENT-CLI-003". The number is padded to
 * three digits so the ids sort and read the same way.
 */
const nextEntityId = (existing: CrmEntity[], type: StoredEntityType): string => {
  const prefix = `${ID_PREFIX[type]}-`;
  const used = existing
    .filter((e) => e.type === type && e.id.startsWith(prefix))
    .map((e) => Number(e.id.slice(prefix.length)))
    .filter((n) => Number.isFinite(n) && n > 0);
  const next = used.length === 0 ? 1 : Math.max(...used) + 1;
  return `${prefix}${String(next).padStart(3, "0")}`;
};

/**
 * Reads the stored entities out of localStorage. Anything unreadable or
 * malformed falls back to the seed records, so a corrupted key can never
 * leave the founder with an empty depot.
 */
const loadEntities = (): CrmEntity[] => {
  if (typeof window === "undefined") return seedEntities;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return seedEntities;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return seedEntities;
    const valid = parsed.filter(
      (item): item is CrmEntity =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as CrmEntity).id === "string" &&
        typeof (item as CrmEntity).name === "string" &&
        (item as CrmEntity).type !== "kol",
    );
    return valid.length > 0 ? valid : seedEntities;
  } catch {
    return seedEntities;
  }
};

/**
 * Projects a KOL master record into a read-only depot row. The id is the
 * numeric `Kol.id` as a string, so a settlement can point at either kind
 * of entity through the same field.
 */
const projectKol = (
  kol: {
    id: number;
    name: string;
    whatsapp: string;
    email: string;
    tags: string[];
    notes?: string;
    status: string;
    payoutDetails?: PayoutDetails;
    dateAdded: string;
  },
): CrmEntity => ({
  id: String(kol.id),
  type: "kol",
  name: kol.name,
  whatsapp: kol.whatsapp,
  email: kol.email,
  status: kol.status === "blacklist" ? "inactive" : "active",
  tags: kol.tags,
  notes: kol.notes,
  payoutDetails: kol.payoutDetails,
  createdAt: kol.dateAdded,
  updatedAt: kol.dateAdded,
});

export const CrmEntitiesProvider = ({ children }: { children: ReactNode }) => {
  // In multi-tenant mode the database holds the depot. The local copy is
  // never shown, so a signed-out browser can never show another
  // workspace's rows.
  const [entities, setEntities] = useState<CrmEntity[]>(
    isSupabaseConfigured ? [] : loadEntities,
  );
  const { kols } = useKol();
  // Records handed out in the same tick but not yet flushed into `entities`.
  // A bulk import calls addEntity many times before React re-renders, so the
  // next id has to be computed against these pending rows too.
  const pendingCreated = useRef<CrmEntity[]>([]);
  const activeWorkspaceId = useActiveWorkspaceId();
  const repo = useMemo(
    () =>
      isSupabaseConfigured && activeWorkspaceId
        ? createWorkspaceRepo(activeWorkspaceId)
        : null,
    [activeWorkspaceId],
  );

  // The pending rows are now in state — the next tick starts from state.
  useEffect(() => {
    pendingCreated.current = [];
  }, [entities]);

  // Persist every change. The depot is the marketer's working copy; the
  // sheet sync is a separate axis and does not own these records.
  useEffect(() => {
    // The database is the system of record in multi-tenant mode, so
    // nothing tenant-shaped is written to this browser's storage.
    if (isSupabaseConfigured) return;
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entities));
    } catch {
      // Storage full or blocked — the session still works in memory.
    }
  }, [entities]);

  // Hydrate from the workspace database. The local mode keeps using the
  // seed records and the local copy.
  useEffect(() => {
    if (!repo) {
      if (isSupabaseConfigured) setEntities([]);
      return;
    }
    let cancelled = false;
    void repo
      .loadEntities()
      .then((rows) => {
        if (!cancelled) setEntities(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        reportSyncIssue(
          "entities",
          err instanceof Error ? err.message : "Could not load the CRM depot.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  const addEntity = useCallback(
    (input: NewCrmEntityInput): CrmEntity => {
      const now = new Date().toISOString();
      const created: CrmEntity = {
        id: nextEntityId([...entities, ...pendingCreated.current], input.type),
        type: input.type,
        name: input.name.trim(),
        contactPerson: input.contactPerson?.trim() || undefined,
        whatsapp: input.whatsapp.trim(),
        email: input.email.trim(),
        status: input.status ?? "active",
        clientStage: input.clientStage ?? (input.type === "client" ? "active" : undefined),
        contacts: input.contacts ?? [],
        tags: input.tags ?? [],
        notes: input.notes?.trim() || undefined,
        payoutDetails: input.payoutDetails,
        category: input.category?.trim() || undefined,
        folderUrl: input.folderUrl?.trim() || undefined,
        historicalAmountHkd: input.historicalAmountHkd,
        staffProfile: input.staffProfile,
        createdAt: now,
        updatedAt: now,
      };
      pendingCreated.current = [...pendingCreated.current, created];
      setEntities((prev) => [...prev, created]);
      if (repo) {
        void repo.saveEntity(created).catch((err: unknown) => {
          reportSyncIssue(
            "entities",
            err instanceof Error ? err.message : "Could not save the record.",
          );
        });
      }
      return created;
    },
    [entities, repo],
  );

  const updateEntity = useCallback(
    (id: string, partial: Partial<CrmEntity>) => {
      setEntities((prev) =>
        prev.map((e) =>
          e.id === id ? { ...e, ...partial, updatedAt: new Date().toISOString() } : e,
        ),
      );
      if (repo) {
        const current = entities.find((e) => e.id === id);
        if (current) {
          const merged: CrmEntity = {
            ...current,
            ...partial,
            updatedAt: new Date().toISOString(),
          };
          void repo.saveEntity(merged).catch((err: unknown) => {
            reportSyncIssue(
              "entities",
              err instanceof Error ? err.message : "Could not save the record.",
            );
          });
        }
      }
    },
    [entities, repo],
  );

  const removeEntity = useCallback(
    (id: string) => {
      setEntities((prev) => prev.filter((e) => e.id !== id));
      if (repo) {
        void repo.deleteEntity(id).catch((err: unknown) => {
          reportSyncIssue(
            "entities",
            err instanceof Error ? err.message : "Could not remove the record.",
          );
        });
      }
    },
    [repo],
  );

  const allEntities = useMemo<CrmEntity[]>(() => {
    const kolRows = kols.map(projectKol);
    return [...kolRows, ...entities];
  }, [kols, entities]);

  const getByType = useCallback(
    (type: CrmEntityType): CrmEntity[] =>
      allEntities.filter((e) => e.type === type),
    [allEntities],
  );

  const getEntityById = useCallback(
    (id: string): CrmEntity | undefined =>
      allEntities.find((e) => e.id === id),
    [allEntities],
  );

  const value = useMemo(
    () => ({
      entities,
      allEntities,
      addEntity,
      updateEntity,
      removeEntity,
      getByType,
      getEntityById,
    }),
    [
      entities,
      allEntities,
      addEntity,
      updateEntity,
      removeEntity,
      getByType,
      getEntityById,
    ],
  );

  return (
    <CrmEntitiesContext.Provider value={value}>
      {children}
    </CrmEntitiesContext.Provider>
  );
};

export const useCrmEntities = (): CrmEntitiesContextValue => {
  const ctx = useContext(CrmEntitiesContext);
  if (!ctx) {
    throw new Error("useCrmEntities must be used within a CrmEntitiesProvider");
  }
  return ctx;
};