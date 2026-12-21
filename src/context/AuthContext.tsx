import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session } from "@supabase/supabase-js";
import { stores as defaultStores } from "@/data/stores";
import { clearLocalTenantData, DOCUMENT_PROFILE_KEY } from "@/lib/localData";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import {
  getActiveWorkspaceId,
  reportSyncIssue,
  useActiveWorkspaceId,
  writeActiveWorkspaceId,
} from "@/lib/workspaceStore";
import {
  defaultDocumentProfile,
  normalizeDocumentProfile,
} from "@/utils/documentTemplates";
import type {
  Store,
  WorkspaceDocumentProfile,
  WorkspaceRole,
  WorkspaceSettings,
  WorkspaceSummary,
} from "@/types";

/**
 * Who is signed in, and which workspace are they looking at.
 *
 * WHERE THIS PROVIDER LIVES MATTERS: it is mounted inside the dashboard
 * branch only, never around the public campaign page. A KOL opening a
 * share link must never pull sign-in state — or any other dashboard-only
 * state — into that tree.
 *
 * When no Supabase project is configured the whole thing degrades into a
 * clean no-op: the dashboard keeps working on localStorage and Google
 * Sheets, and there is no sign-in screen at all.
 */

export type AuthMode = "local" | "supabase";

/** Where a local-mode workspace keeps its Step 0 brand and branches. */
const LOCAL_SETTINGS_KEY = "legionone_workspace_settings_v1";

/** The result of asking the server to create the caller's first workspace. */
export interface CreateWorkspaceResult {
  ok: boolean;
  error?: string;
}

export interface AuthContextValue {
  /** "local" when no Supabase project is configured. */
  mode: AuthMode;
  /** The live Supabase session, or null when nobody is signed in. */
  session: Session | null;
  /** True until the stored session has been read back. */
  loading: boolean;
  /** The workspaces the signed-in user belongs to. */
  workspaces: WorkspaceSummary[];
  /** The workspace the dashboard is scoped to, or null. */
  activeWorkspaceId: string | null;
  /** The role the user holds in the active workspace. */
  activeRole: WorkspaceRole | null;
  /** The signed-in email, or null. */
  email: string | null;
  /** The active workspace brand name — what the brand_name variable resolves to. */
  brandName: string;
  /** The active workspace pickup branches (empty when none are set). */
  workspaceStores: Store[];
  /** The active workspace Document Template Studio profile. */
  documentProfile: WorkspaceDocumentProfile;
  /**
   * Signs in with an email and a password.
   *
   * Returns null on success, or a message to show the user. The password
   * is never stored and never logged.
   */
  signInWithPassword: (email: string, password: string) => Promise<string | null>;
  /**
   * Registers a new account. Returns null once a session exists, or a
   * message to show — including the "confirm your email first" notice,
   * which is a normal outcome, not a failure.
   */
  signUpWithPassword: (email: string, password: string) => Promise<string | null>;
  /**
   * Step 0: creates the caller own workspace and makes them its owner.
   *
   * The row cannot be inserted from the browser — the insert policy needs an
   * owner membership that does not exist yet — so this calls the
   * create_my_workspace RPC, which binds the caller to auth.uid() server-side.
   */
  createWorkspace: (name: string, brandName?: string) => Promise<CreateWorkspaceResult>;
  /**
   * Step 0: saves the brand name and pickup branches. Persists to the
   * workspace row in Supabase mode, and to this browser in local mode.
   * Returns null on success, or a message to show.
   */
  updateWorkspaceSettings: (settings: WorkspaceSettings) => Promise<string | null>;
  /** Saves the Document Template Studio profile to the workspace or this browser. */
  updateDocumentProfile: (profile: WorkspaceDocumentProfile) => Promise<string | null>;
  /** Signs out and clears the active workspace. */
  signOut: () => Promise<void>;
  /** Points the dashboard at another workspace the user belongs to. */
  setActiveWorkspaceId: (workspaceId: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface MembershipRow {
  workspace_id: string;
  role: string;
}

interface WorkspaceRow {
  id: string;
  name: string;
  slug: string;
  brand_name: string | null;
  stores: unknown;
  document_profile: unknown;
}

/** Narrows a jsonb stores value to the branches the UI can render. */
const readStores = (value: unknown): Store[] => {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is Store => {
    if (!entry || typeof entry !== "object") return false;
    const candidate = entry as Partial<Store>;
    return typeof candidate.id === "string" && typeof candidate.name === "string";
  });
};

/**
 * The Step 0 settings a local-mode browser saved, or the demo defaults.
 *
 * An empty saved list is respected — it means the founder removed every
 * branch — while a missing key means the demo stores are still in play.
 */
const readLocalSettings = (): WorkspaceSettings => {
  const fallback: WorkspaceSettings = { brandName: "", stores: defaultStores };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(LOCAL_SETTINGS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<WorkspaceSettings>;
    const brandName = typeof parsed.brandName === "string" ? parsed.brandName : "";
    const hasStores = Array.isArray(parsed.stores);
    return {
      brandName,
      stores: hasStores ? readStores(parsed.stores) : defaultStores,
    };
  } catch {
    return fallback;
  }
};

const writeLocalSettings = (settings: WorkspaceSettings): void => {
  try {
    window.localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable — the setting holds for this session only */
  }
};

const readLocalDocumentProfile = (brandName?: string): WorkspaceDocumentProfile => {
  if (typeof window === "undefined") return defaultDocumentProfile(brandName);
  try {
    const raw = window.localStorage.getItem(DOCUMENT_PROFILE_KEY);
    if (!raw) return defaultDocumentProfile(brandName);
    return normalizeDocumentProfile(JSON.parse(raw), brandName);
  } catch {
    return defaultDocumentProfile(brandName);
  }
};

const writeLocalDocumentProfile = (profile: WorkspaceDocumentProfile): void => {
  try {
    window.localStorage.setItem(DOCUMENT_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    /* storage unavailable — the profile holds for this session only */
  }
};

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [ready, setReady] = useState<boolean>(false);
  const [workspacesLoading, setWorkspacesLoading] = useState<boolean>(false);
  const [localSettings, setLocalSettings] = useState<WorkspaceSettings>(readLocalSettings);
  const [localDocumentProfile, setLocalDocumentProfile] = useState<WorkspaceDocumentProfile>(() =>
    readLocalDocumentProfile(readLocalSettings().brandName),
  );
  const activeWorkspaceId = useActiveWorkspaceId();

  /**
   * Loads the workspaces the signed-in user belongs to.
   *
   * Two queries instead of one embedded join: the membership table is
   * the source of truth for the role, and the workspace names are only
   * ever decoration.
   */
  const loadWorkspaces = useCallback(async (userId: string): Promise<void> => {
    if (!supabase) return;

    const memberResult = await supabase
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("user_id", userId);
    if (memberResult.error) {
      reportSyncIssue("auth", "Could not load your workspaces — " + memberResult.error.message);
      setWorkspaces([]);
      return;
    }

    const memberships = (memberResult.data ?? []) as MembershipRow[];
    if (memberships.length === 0) {
      setWorkspaces([]);
      writeActiveWorkspaceId(null);
      return;
    }

    const workspaceResult = await supabase
      .from("workspaces")
      .select("id, name, slug, brand_name, stores, document_profile")
      .in(
        "id",
        memberships.map((m) => m.workspace_id),
      );
    if (workspaceResult.error) {
      reportSyncIssue("auth", "Could not load your workspaces — " + workspaceResult.error.message);
      setWorkspaces([]);
      return;
    }

    const byId = new Map(
      ((workspaceResult.data ?? []) as WorkspaceRow[]).map((row) => [row.id, row]),
    );
    const list: WorkspaceSummary[] = memberships.map((membership) => {
      const workspace = byId.get(membership.workspace_id);
      return {
        id: membership.workspace_id,
        name: workspace?.name ?? "Workspace",
        slug: workspace?.slug ?? "",
        role: (membership.role as WorkspaceRole) ?? "member",
        brandName: workspace?.brand_name ?? undefined,
        stores: readStores(workspace?.stores),
        documentProfile: normalizeDocumentProfile(
          workspace?.document_profile,
          workspace?.brand_name ?? workspace?.name,
        ),
      };
    });
    setWorkspaces(list);

    /*
     * A workspace id left over from an earlier sign-in must not survive
     * this one — the user may not even belong to it any more. Only a
     * workspace they are actually a member of is kept.
     */
    const current = getActiveWorkspaceId();
    const stillValid = current !== null && list.some((w) => w.id === current);
    writeActiveWorkspaceId(stillValid ? current : list[0].id);
  }, []);

  // Read the stored session back, and keep listening for changes.
  useEffect(() => {
    if (!supabase) {
      setReady(true);
      return;
    }
    let active = true;

    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session ?? null);
      setReady(true);
    });

    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setReady(true);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // Load the workspaces whenever the signed-in user changes.
  useEffect(() => {
    if (!supabase) return;
    const userId = session?.user?.id;
    if (!userId) {
      setWorkspacesLoading(false);
      setWorkspaces([]);
      writeActiveWorkspaceId(null);
      return;
    }
    let cancelled = false;
    setWorkspacesLoading(true);
    void loadWorkspaces(userId).finally(() => {
      if (!cancelled) setWorkspacesLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [session, loadWorkspaces]);

  const signInWithPassword = useCallback(
    async (email: string, password: string): Promise<string | null> => {
      if (!supabase) return null;
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      return error ? error.message : null;
    },
    [],
  );

  const signUpWithPassword = useCallback(
    async (email: string, password: string): Promise<string | null> => {
      if (!supabase) return "Account sign-up is not configured for this build.";
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        /*
         * Come back to the dashboard shell after confirming, not to a
         * provider default. The hash router takes over from there.
         */
        options: {
          emailRedirectTo: window.location.origin + window.location.pathname,
        },
      });
      if (error) return error.message;
      if (!data.session) {
        return "Account created. Open the confirmation link we emailed you, then sign in.";
      }
      return null;
    },
    [],
  );

  const createWorkspace = useCallback(
    async (name: string, brandName?: string): Promise<CreateWorkspaceResult> => {
      if (!supabase) {
        return { ok: false, error: "Workspaces are not configured for this build." };
      }
      const cleanName = name.trim();
      if (!cleanName) return { ok: false, error: "Give your company a name first." };

      const { data, error } = await supabase.rpc("create_my_workspace", {
        p_name: cleanName,
        p_brand_name: brandName?.trim() ? brandName.trim() : null,
      });
      if (error) return { ok: false, error: error.message };

      const rows = Array.isArray(data) ? (data as { id?: string }[]) : [];
      const createdId = rows[0]?.id;

      const userId = session?.user?.id;
      if (userId) await loadWorkspaces(userId);
      if (createdId) writeActiveWorkspaceId(createdId);
      return { ok: true };
    },
    [loadWorkspaces, session],
  );

  const updateWorkspaceSettings = useCallback(
    async (settings: WorkspaceSettings): Promise<string | null> => {
      const brandName = settings.brandName.trim();
      const nextStores = settings.stores;

      if (!supabase) {
        // Local mode: this browser owns the workspace, so it owns the settings.
        const next: WorkspaceSettings = { brandName, stores: nextStores };
        setLocalSettings(next);
        writeLocalSettings(next);
        return null;
      }

      if (!activeWorkspaceId) {
        // Signed in but not in a workspace: there is nothing to write to, and
        // claiming "Saved" would be a lie. Say so instead.
        return "This account has no workspace yet — create one first.";
      }

      const { error } = await supabase
        .from("workspaces")
        .update({ brand_name: brandName, stores: nextStores })
        .eq("id", activeWorkspaceId);
      if (error) return error.message;

      setWorkspaces((prev) =>
        prev.map((workspace) =>
          workspace.id === activeWorkspaceId
            ? { ...workspace, brandName, stores: nextStores }
            : workspace,
        ),
      );
      return null;
    },
    [activeWorkspaceId],
  );

  const signOut = useCallback(async (): Promise<void> => {
    if (supabase) {
      const { error } = await supabase.auth.signOut();
      if (error) reportSyncIssue("auth", "Could not sign out — " + error.message);
    }
    writeActiveWorkspaceId(null);
    // A shared browser must not keep the previous workspace's records.
    clearLocalTenantData();
    setLocalDocumentProfile(defaultDocumentProfile(localSettings.brandName));
    setWorkspaces([]);
    setSession(null);
  }, [localSettings.brandName]);

  const setActiveWorkspaceId = useCallback((workspaceId: string) => {
    writeActiveWorkspaceId(workspaceId);
  }, []);

  const activeRole = useMemo<WorkspaceRole | null>(
    () => workspaces.find((w) => w.id === activeWorkspaceId)?.role ?? null,
    [workspaces, activeWorkspaceId],
  );

  const mode: AuthMode = isSupabaseConfigured ? "supabase" : "local";

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId],
  );

  /*
   * What the rest of the dashboard reads. Step 0 is optional, so both values
   * have a sensible fallback: the workspace name stands in for a brand that
   * was never set, and the demo branches only apply while no real workspace
   * exists.
   */
  const brandName =
    mode === "local"
      ? localSettings.brandName
      : activeWorkspace?.brandName?.trim() || activeWorkspace?.name || "";

  const workspaceStores =
    mode === "local" ? localSettings.stores : (activeWorkspace?.stores ?? []);

  const documentProfile = useMemo<WorkspaceDocumentProfile>(
    () =>
      mode === "local"
        ? localDocumentProfile
        : activeWorkspace?.documentProfile ?? defaultDocumentProfile(brandName),
    [mode, localDocumentProfile, activeWorkspace, brandName],
  );

  const updateDocumentProfile = useCallback(
    async (profile: WorkspaceDocumentProfile): Promise<string | null> => {
      const next = normalizeDocumentProfile(profile, brandName);
      if (mode === "local" || !supabase) {
        setLocalDocumentProfile(next);
        writeLocalDocumentProfile(next);
        return null;
      }
      if (!activeWorkspaceId) {
        return "This account has no workspace yet — create one first.";
      }
      const { error } = await supabase
        .from("workspaces")
        .update({ document_profile: next })
        .eq("id", activeWorkspaceId);
      if (error) return error.message;
      setWorkspaces((prev) =>
        prev.map((workspace) =>
          workspace.id === activeWorkspaceId
            ? { ...workspace, documentProfile: next }
            : workspace,
        ),
      );
      return null;
    },
    [activeWorkspaceId, brandName, mode],
  );

  const value = useMemo(
    () => ({
      mode,
      session,
      loading: !ready || workspacesLoading,
      workspaces,
      activeWorkspaceId,
      activeRole,
      email: session?.user?.email ?? null,
      brandName,
      workspaceStores,
      documentProfile,
      signInWithPassword,
      signUpWithPassword,
      createWorkspace,
      updateWorkspaceSettings,
      updateDocumentProfile,
      signOut,
      setActiveWorkspaceId,
    }),
    [
      mode,
      session,
      ready,
      workspacesLoading,
      workspaces,
      activeWorkspaceId,
      activeRole,
      brandName,
      workspaceStores,
      documentProfile,
      updateDocumentProfile,
      signInWithPassword,
      signUpWithPassword,
      createWorkspace,
      updateWorkspaceSettings,
      signOut,
      setActiveWorkspaceId,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextValue => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
};
