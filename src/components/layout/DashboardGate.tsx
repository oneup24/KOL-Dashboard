
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Outlet } from "react-router-dom";
import {
  AlertCircle,
  Building2,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  UserPlus,
} from "lucide-react";
import { dashboardCode } from "@/components/layout/dashboardAccess";
import { useAuth } from "@/context/AuthContext";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";

const STORAGE_KEY = "fx.kol.dashboardUnlocked";

interface UnlockRecord {
  /** Length of the code that unlocked the dashboard. */
  len: number;
  /** A simple hash of that code — the code itself is never stored. */
  hash: number;
}

/**
 * FNV-1a. A cheap, non-cryptographic hash: it keeps the access code out
 * of localStorage and out of the comparison, which is all it is for.
 */
const fingerprint = (value: string): number => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
};

/** Compares two hashes without bailing out on the first difference. */
const sameFingerprint = (a: number, b: number): boolean => {
  let diff = (a ^ b) >>> 0;
  diff |= diff >>> 16;
  diff |= diff >>> 8;
  diff |= diff >>> 4;
  diff |= diff >>> 2;
  diff |= diff >>> 1;
  return diff === 0;
};

const readUnlock = (): UnlockRecord | null => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UnlockRecord>;
    if (typeof parsed?.len !== "number" || typeof parsed?.hash !== "number") return null;
    return { len: parsed.len, hash: parsed.hash };
  } catch {
    return null;
  }
};

const writeUnlock = (record: UnlockRecord | null) => {
  try {
    if (record) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable — the code is asked for again next time */
  }
};

/** The record that proves the browser has already been unlocked. */
const unlockRecord = (code: string): UnlockRecord => ({
  len: code.length,
  hash: fingerprint(code),
});

/**
 * The card both gates sit in.
 *
 * The access-code gate is a speed bump for the local deployment; the
 * sign-in gate is the real multi-tenant boundary. They share the look so
 * the dashboard does not change shape between the two.
 */
const GateShell = ({ children }: { children: ReactNode }) => (
  <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6 font-sans">
    <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200/80 p-8">
      <div className="flex items-center gap-2.5">
        <div className="w-9 h-9 bg-slate-900 rounded-md flex items-center justify-center text-white font-semibold text-[11px] tracking-tight">
          L1
        </div>
        <p className="font-semibold text-slate-900 text-sm tracking-tight">LegionOne</p>
      </div>
      {children}
    </div>
  </div>
);

/**
 * The original access-code gate.
 *
 * With no `VITE_DASHBOARD_CODE` configured the dashboard stays open — the
 * marketer must never be locked out of their own tool by a missing env
 * var. With a code configured, every dashboard route asks for it first.
 */
const CodeGate = () => {
  const required = dashboardCode;
  const expected = useMemo(() => (required ? unlockRecord(required) : null), [required]);

  const [unlocked, setUnlocked] = useState<boolean>(() => {
    if (!expected) return true;
    const stored = readUnlock();
    if (!stored) return false;
    return stored.len === expected.len && sameFingerprint(stored.hash, expected.hash);
  });
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  // If the configured code changes, an old unlock flag must not carry over.
  useEffect(() => {
    if (!expected) return;
    const stored = readUnlock();
    if (!stored) return;
    const stillValid =
      stored.len === expected.len && sameFingerprint(stored.hash, expected.hash);
    if (!stillValid) {
      writeUnlock(null);
      setUnlocked(false);
    }
  }, [expected]);

  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!expected) return;
      const candidate = unlockRecord(value);
      const matches =
        candidate.len === expected.len && sameFingerprint(candidate.hash, expected.hash);
      if (!matches) {
        // The entered code is never logged and never stored.
        setError("That code is not right. Check the code from the marketing team and try again.");
        return;
      }
      writeUnlock(expected);
      setUnlocked(true);
      setError(null);
      setValue("");
    },
    [expected, value],
  );

  if (!expected || unlocked) return <Outlet />;

  return (
    <GateShell>
      <h1 className="mt-7 text-xl font-bold text-slate-900">Dashboard access</h1>
      <p className="mt-1.5 text-sm text-slate-500">
        This area is for the LegionOne marketing team. Enter the access code to continue.
      </p>

      <form onSubmit={submit} className="mt-6 space-y-3">
        <label htmlFor="dashboard-access-code" className="sr-only">
          Access code
        </label>
        <div className="relative">
          <Lock
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            id="dashboard-access-code"
            type="password"
            value={value}
            autoFocus
            autoComplete="current-password"
            placeholder="Access code"
            onChange={(event) => {
              setValue(event.target.value);
              if (error) setError(null);
            }}
            className="w-full pl-9 pr-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
          />
        </div>

        {error ? (
          <p
            role="alert"
            className="flex items-start gap-1.5 text-xs text-rose-600 leading-relaxed"
          >
            <AlertCircle size={13} className="mt-0.5 flex-shrink-0" />
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
        >
          <KeyRound size={14} /> Unlock dashboard
        </button>
      </form>

      <p className="mt-6 text-xs text-slate-400 leading-relaxed">
        This gate keeps casual visitors out of the CRM. It is not a substitute for controlling
        who can open the underlying Google Sheet.
      </p>
    </GateShell>
  );
};

/**
 * The multi-tenant sign-in gate.
 *
 * This is the real boundary: Supabase checks the credentials, row level
 * security checks that the account belongs to the workspace it is about
 * to open. Nothing behind this screen is reachable without a session.
 */
const AuthGate = () => {
  const {
    session,
    loading,
    activeWorkspaceId,
    signInWithPassword,
    signUpWithPassword,
    createWorkspace,
    signOut,
  } = useAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A sign-up message is a notice, not a failure — the account may simply
  // be waiting for its confirmation link.
  const [notice, setNotice] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("");
  const [brandDraft, setBrandDraft] = useState("");
  const [creating, setCreating] = useState(false);

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setError(null);
      setNotice(null);
      setResetNotice(null);
      const cleanEmail = email.trim();
      if (!cleanEmail || !password.trim()) {
        setError("Please enter your email and password.");
        return;
      }
      setSubmitting(true);
      try {
        const message =
          mode === "signup"
            ? await signUpWithPassword(cleanEmail, password)
            : await signInWithPassword(cleanEmail, password);
        // The message is what Supabase says is wrong; the password itself
        // is never stored and never logged.
        if (message) {
          if (mode === "signup") setNotice(message);
          else setError(message);
        }
      } finally {
        setSubmitting(false);
      }
    },
    [email, password, signInWithPassword, signUpWithPassword, mode],
  );

  const handleForgotPassword = useCallback(async () => {
    setError(null);
    setNotice(null);
    setResetNotice(null);
    const target = email.trim();
    if (!target) {
      setError("Please enter your email address first.");
      return;
    }
    if (!supabase) {
      setError("Password reset is not available in this build.");
      return;
    }
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(target);
      if (resetError) {
        setError(resetError.message);
        return;
      }
      setResetNotice("If an account exists for that email, a reset link has been sent.");
    } catch {
      setError("Could not send the reset email right now. Please try again.");
    }
  }, [email]);

  /**
   * Step 0, second half: a brand-new account has no workspace, and the
   * dashboard cannot invent one for it — the insert policy needs an owner
   * membership that does not exist yet. The RPC creates both rows at once
   * and binds the account server-side.
   */
  const createFirstWorkspace = useCallback(async () => {
    setError(null);
    setCreating(true);
    try {
      const result = await createWorkspace(workspaceName, brandDraft);
      if (!result.ok) setError(result.error ?? "Could not create the workspace.");
    } finally {
      setCreating(false);
    }
  }, [brandDraft, createWorkspace, workspaceName]);

  if (loading) {
    return (
      <GateShell>
        <Loader2 size={28} className="mx-auto mt-8 animate-spin text-slate-300" />
        <p className="mt-4 text-center text-sm text-slate-500">Checking your session…</p>
      </GateShell>
    );
  }

  if (!session) {
    return (
      <GateShell>
        <h1 className="mt-7 text-xl font-bold text-slate-900">
          {mode === "signup" ? "Create account" : "Sign in"}
        </h1>
        <p className="mt-1.5 text-sm text-slate-500">
          {mode === "signup"
            ? "Register with your work email, then create your company workspace."
            : "This area is for the marketing team. Sign in to open your workspace."}
        </p>

        <form onSubmit={submit} noValidate className="mt-6 space-y-3">
          <label htmlFor="dashboard-signin-email" className="sr-only">
            Email
          </label>
          <input
            id="dashboard-signin-email"
            type="email"
            value={email}
            autoFocus
            autoComplete={mode === "signup" ? "email" : "username"}
            placeholder="you@company.com"
            onChange={(event) => {
              setEmail(event.target.value);
              if (error) setError(null);
              if (resetNotice) setResetNotice(null);
            }}
            className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
          />

          <label htmlFor="dashboard-signin-password" className="sr-only">
            Password
          </label>
          <div className="relative">
            <Lock
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              id="dashboard-signin-password"
              type="password"
              value={password}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              placeholder="Password"
              onChange={(event) => {
                setPassword(event.target.value);
                if (error) setError(null);
              }}
              className="w-full pl-9 pr-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
            />
          </div>

          {error ? (
            <p
              role="alert"
              className="flex items-start gap-1.5 text-xs text-rose-600 leading-relaxed"
            >
              <AlertCircle size={13} className="mt-0.5 flex-shrink-0" />
              {error}
            </p>
          ) : null}

          {notice ? (
            <p
              role="status"
              className="flex items-start gap-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 leading-relaxed"
            >
              <UserPlus size={13} className="mt-0.5 flex-shrink-0" />
              {notice}
            </p>
          ) : null}

          {resetNotice ? (
            <p
              role="status"
              className="flex items-start gap-1.5 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 leading-relaxed"
            >
              <KeyRound size={13} className="mt-0.5 flex-shrink-0" />
              {resetNotice}
            </p>
          ) : null}

          {mode === "signin" ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleForgotPassword()}
                className="text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                Forgot password?
              </button>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <LogIn size={14} />
            )}
            {submitting
              ? mode === "signup"
                ? "Creating account…"
                : "Signing in…"
              : mode === "signup"
                ? "Create account"
                : "Sign in"}
          </button>
        </form>

        <button
          type="button"
          onClick={() => {
            setMode(mode === "signup" ? "signin" : "signup");
            setError(null);
            setNotice(null);
            setResetNotice(null);
          }}
          className="mt-4 w-full text-center text-xs font-medium text-slate-500 hover:text-slate-800"
        >
          {mode === "signup"
            ? "Already have an account? Sign in"
            : "New here? Create an account"}
        </button>
      </GateShell>
    );
  }

  /*
   * Step 0. A signed-in account with no workspace is not an error: it is a
   * brand-new customer who has not created their company yet. Telling them to
   * ask the owner for an invite was a dead end — there is no owner yet.
   */
  if (!activeWorkspaceId) {
    return (
      <GateShell>
        <div className="mt-8 w-12 h-12 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
          <Building2 size={22} />
        </div>
        <h1 className="mt-5 text-xl font-bold text-slate-900 text-center">Create your workspace</h1>
        <p className="mt-2 text-sm text-slate-500 text-center leading-relaxed">
          Step 0. Name your company and we will set up its workspace, brand and pickup branches.
        </p>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void createFirstWorkspace();
          }}
          className="mt-6 space-y-3"
        >
          <label htmlFor="workspace-name" className="sr-only">
            Company / workspace name
          </label>
          <input
            id="workspace-name"
            value={workspaceName}
            autoFocus
            autoComplete="organization"
            placeholder="Company / workspace name"
            onChange={(event) => {
              setWorkspaceName(event.target.value);
              if (error) setError(null);
            }}
            className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
          />

          <label htmlFor="workspace-brand" className="sr-only">
            Brand display name (optional)
          </label>
          <input
            id="workspace-brand"
            value={brandDraft}
            autoComplete="organization"
            placeholder="Brand display name (optional)"
            onChange={(event) => setBrandDraft(event.target.value)}
            className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
          />

          {error ? (
            <p
              role="alert"
              className="flex items-start gap-1.5 text-xs text-rose-600 leading-relaxed"
            >
              <AlertCircle size={13} className="mt-0.5 flex-shrink-0" />
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={creating || !workspaceName.trim()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 disabled:opacity-60"
          >
            {creating ? <Loader2 size={14} className="animate-spin" /> : <Building2 size={14} />}
            {creating ? "Creating…" : "Create workspace & enter"}
          </button>
        </form>

        <button
          type="button"
          onClick={() => void signOut()}
          className="mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 border border-slate-200 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-50"
        >
          Sign out
        </button>
      </GateShell>
    );
  }

  return <Outlet />;
};

/**
 * Wraps the dashboard routes.
 *
 * Two gates, never both: with a Supabase project configured the sign-in
 * screen is the boundary; without one, the original access-code gate
 * applies unchanged. The public campaign page (`/c/:slug`) is a separate
 * branch of the route tree and is never gated — a KOL applying has no
 * reason to hold a code or an account.
 */
const DashboardGate = () => {
  if (!isSupabaseConfigured) return <CodeGate />;
  return <AuthGate />;
};

export default DashboardGate;
