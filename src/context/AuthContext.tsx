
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
import { clearLocalTenantData } from "@/lib/localData";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import {
  getActiveWorkspaceId,
  reportSyncIssue,
  useActiveWorkspaceId,
  writeActiveWorkspaceId,
} from "@/lib/workspaceStore";
import type { WorkspaceRole, WorkspaceSummary } from "@/types";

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

export interface AuthContextValue {
  /** `local` when no Supabase project is configured. */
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
  /**
   * Signs in with an email and a password.
   *
   * Returns null on success, or a message to show the user. The password
   * is never stored and never logged.
   */
  signInWithPassword: (email: string, password: string) => Promise<string | null>;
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
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [ready, setReady] = useState<boolean>(false);
  const [workspacesLoading, setWorkspacesLoading] = useState<boolean>(false);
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
      reportSyncIssue("auth", `Could not load your workspaces — ${memberResult.error.message}`);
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
      .select("id, name, slug")
      .in(
        "id",
        memberships.map((m) => m.workspace_id),
      );
    if (workspaceResult.error) {
      reportSyncIssue("auth", `Could not load your workspaces — ${workspaceResult.error.message}`);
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

  const signOut = useCallback(async (): Promise<void> => {
    if (supabase) {
      const { error } = await supabase.auth.signOut();
      if (error) reportSyncIssue("auth", `Could not sign out — ${error.message}`);
    }
    writeActiveWorkspaceId(null);
    // A shared browser must not keep the previous workspace's records.
    clearLocalTenantData();
    setWorkspaces([]);
    setSession(null);
  }, []);

  const setActiveWorkspaceId = useCallback((workspaceId: string) => {
    writeActiveWorkspaceId(workspaceId);
  }, []);

  const activeRole = useMemo<WorkspaceRole | null>(
    () => workspaces.find((w) => w.id === activeWorkspaceId)?.role ?? null,
    [workspaces, activeWorkspaceId],
  );

  const mode: AuthMode = isSupabaseConfigured ? "supabase" : "local";

  const value = useMemo(
    () => ({
      mode,
      session,
      loading: !ready || workspacesLoading,
      workspaces,
      activeWorkspaceId,
      activeRole,
      email: session?.user?.email ?? null,
      signInWithPassword,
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
      signInWithPassword,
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
