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
import { DOCUMENT_INBOX_KEY } from "@/lib/localData";
import { isSupabaseConfigured } from "@/lib/supabase";
import { createWorkspaceRepo } from "@/services/supabaseRepo";
import { reportSyncIssue, useActiveWorkspaceId } from "@/lib/workspaceStore";
import type {
  DocumentInboxItem,
  DocumentInboxPayload,
  DocumentInboxType,
} from "@/types";

const STORAGE_KEY = DOCUMENT_INBOX_KEY;

/** What a caller supplies when sending a parsed document to the inbox. */
export interface NewDocumentInboxItemInput {
  fileName: string;
  mimeType: string;
  provider: "minimax" | "openrouter" | "manual";
  docType: DocumentInboxType;
  payload: DocumentInboxPayload;
  /** Local file kept in memory only, for this session's preview. */
  previewFile?: File;
}

export interface DocumentInboxLinks {
  linkedClientId: string;
  linkedRecordType: DocumentInboxType;
  linkedRecordId: string;
}

interface DocumentInboxContextValue {
  items: DocumentInboxItem[];
  pendingCount: number;
  addItems: (entries: NewDocumentInboxItemInput[]) => DocumentInboxItem[];
  updateItem: (id: string, partial: Partial<DocumentInboxItem>) => void;
  toggleVerified: (id: string, next: boolean) => void;
  dismissItem: (id: string) => void;
  markImported: (id: string, links: DocumentInboxLinks) => void;
  attachPreviewFile: (id: string, file: File) => void;
  getPreviewUrl: (id: string) => string | undefined;
}

const DocumentInboxContext = createContext<DocumentInboxContextValue | null>(null);

const generateInboxId = (): string => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const uuid =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return "INBX-" + stamp + "-" + uuid.replace(/-/g, "").slice(0, 8).toUpperCase();
};

const loadInbox = (): DocumentInboxItem[] => {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DocumentInboxItem =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as DocumentInboxItem).id === "string" &&
        typeof (item as DocumentInboxItem).fileName === "string" &&
        typeof (item as DocumentInboxItem).status === "string" &&
        typeof (item as DocumentInboxItem).payload === "object",
    );
  } catch {
    return [];
  }
};

/**
 * The Document Staging Inbox.
 *
 * Parsed documents wait here until the founder verifies the amount,
 * reference and document type. Raw files never leave the browser: only the
 * extracted text payload is stored, and previews are session-only blob URLs.
 */
export const DocumentInboxProvider = ({ children }: { children: ReactNode }) => {
  const [items, setItems] = useState<DocumentInboxItem[]>(
    isSupabaseConfigured ? [] : loadInbox,
  );
  const itemsRef = useRef<DocumentInboxItem[]>(items);
  const previewUrlsRef = useRef<Map<string, string>>(new Map());
  const [previewRevision, setPreviewRevision] = useState(0);
  const activeWorkspaceId = useActiveWorkspaceId();
  const repo = useMemo(
    () =>
      isSupabaseConfigured && activeWorkspaceId
        ? createWorkspaceRepo(activeWorkspaceId)
        : null,
    [activeWorkspaceId],
  );

  const revokePreview = useCallback((id: string) => {
    const url = previewUrlsRef.current.get(id);
    if (!url) return;
    URL.revokeObjectURL(url);
    previewUrlsRef.current.delete(id);
  }, []);

  const revokeAllPreviews = useCallback(() => {
    for (const url of previewUrlsRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    previewUrlsRef.current.clear();
    setPreviewRevision((n) => n + 1);
  }, []);

  // Session preview URLs die with the provider.
  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const scopeIssue = useCallback((err: unknown, fallback: string) => {
    reportSyncIssue("inbox", err instanceof Error ? err.message : fallback);
  }, []);

  const persistItem = useCallback(
    (item: DocumentInboxItem) => {
      if (!repo) return;
      void repo.saveDocumentInboxItem(item).catch((err: unknown) => {
        scopeIssue(err, "Could not save the document inbox item.");
      });
    },
    [repo, scopeIssue],
  );

  // In local mode the inbox survives a reload in localStorage; in
  // multi-tenant mode the database is the system of record.
  useEffect(() => {
    if (isSupabaseConfigured) return;
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Storage full or blocked — the session still works in memory.
    }
  }, [items]);

  // Hydrate from the workspace database; clear when signed out.
  useEffect(() => {
    revokeAllPreviews();
    if (!repo) {
      if (isSupabaseConfigured) {
        itemsRef.current = [];
        setItems([]);
      }
      return;
    }
    let cancelled = false;
    void repo
      .loadDocumentInbox()
      .then((rows) => {
        if (cancelled) return;
        itemsRef.current = rows;
        setItems(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        scopeIssue(err, "Could not load the document inbox.");
      });
    return () => {
      cancelled = true;
    };
  }, [repo, revokeAllPreviews, scopeIssue]);

  const attachPreviewFile = useCallback(
    (id: string, file: File) => {
      revokePreview(id);
      const url = URL.createObjectURL(file);
      previewUrlsRef.current.set(id, url);
      setPreviewRevision((n) => n + 1);
    },
    [revokePreview],
  );

  const addItems = useCallback(
    (entries: NewDocumentInboxItemInput[]): DocumentInboxItem[] => {
      const now = new Date().toISOString();
      const created: DocumentInboxItem[] = entries.map((entry) => ({
        id: generateInboxId(),
        fileName: entry.fileName,
        mimeType: entry.mimeType,
        provider: entry.provider,
        docType: entry.docType,
        status: "pending",
        verified: false,
        imported: false,
        payload: entry.payload,
        createdAt: now,
        updatedAt: now,
      }));
      if (created.length === 0) return created;

      for (let index = 0; index < created.length; index += 1) {
        const file = entries[index].previewFile;
        if (!file) continue;
        const url = URL.createObjectURL(file);
        previewUrlsRef.current.set(created[index].id, url);
      }
      if (created.some((_, index) => entries[index].previewFile)) {
        setPreviewRevision((n) => n + 1);
      }

      itemsRef.current = [...created, ...itemsRef.current];
      setItems(itemsRef.current);
      for (const item of created) persistItem(item);
      return created;
    },
    [persistItem],
  );

  const applyUpdate = useCallback(
    (id: string, change: (item: DocumentInboxItem) => DocumentInboxItem) => {
      const current = itemsRef.current.find((item) => item.id === id);
      if (!current) return;
      const updated: DocumentInboxItem = {
        ...change(current),
        id: current.id,
        updatedAt: new Date().toISOString(),
      };
      itemsRef.current = itemsRef.current.map((item) => (item.id === id ? updated : item));
      setItems(itemsRef.current);
      persistItem(updated);
    },
    [persistItem],
  );

  const updateItem = useCallback(
    (id: string, partial: Partial<DocumentInboxItem>) => {
      applyUpdate(id, (item) => ({ ...item, ...partial }));
    },
    [applyUpdate],
  );

  const toggleVerified = useCallback(
    (id: string, next: boolean) => {
      applyUpdate(id, (item) => ({ ...item, verified: next }));
    },
    [applyUpdate],
  );

  const dismissItem = useCallback(
    (id: string) => {
      applyUpdate(id, (item) => ({ ...item, status: "dismissed" }));
    },
    [applyUpdate],
  );

  const markImported = useCallback(
    (id: string, links: DocumentInboxLinks) => {
      applyUpdate(id, (item) => ({
        ...item,
        status: "imported",
        verified: true,
        imported: true,
        linkedClientId: links.linkedClientId,
        linkedRecordType: links.linkedRecordType,
        linkedRecordId: links.linkedRecordId,
      }));
    },
    [applyUpdate],
  );

  const getPreviewUrl = useCallback(
    (id: string): string | undefined => {
      // Reading previewRevision makes consumers re-read after a local re-attach.
      void previewRevision;
      return previewUrlsRef.current.get(id);
    },
    [previewRevision],
  );

  const pendingCount = useMemo(
    () => items.filter((item) => item.status === "pending").length,
    [items],
  );

  const value = useMemo(
    () => ({
      items,
      pendingCount,
      addItems,
      updateItem,
      toggleVerified,
      dismissItem,
      markImported,
      attachPreviewFile,
      getPreviewUrl,
    }),
    [
      items,
      pendingCount,
      addItems,
      updateItem,
      toggleVerified,
      dismissItem,
      markImported,
      attachPreviewFile,
      getPreviewUrl,
    ],
  );

  return (
    <DocumentInboxContext.Provider value={value}>
      {children}
    </DocumentInboxContext.Provider>
  );
};

export const useDocumentInbox = (): DocumentInboxContextValue => {
  const ctx = useContext(DocumentInboxContext);
  if (!ctx) {
    throw new Error("useDocumentInbox must be used within a DocumentInboxProvider");
  }
  return ctx;
};
