
import { useSyncExternalStore } from "react";

/**
 * The active workspace and the last failed write — shared state that
 * deliberately lives outside React.
 *
 * WHY A MODULE STORE AND NOT A CONTEXT: the workspace id has to reach
 * the CRM / settlement / campaign contexts, and those sit ABOVE the
 * router so the public campaign page can read the shared campaign model.
 * The auth context, by contrast, must sit INSIDE the dashboard branch
 * only, so a KOL opening a share link never pulls sign-in state into
 * that tree.
 *
 * A module-level external store is the one shape that satisfies both:
 * the dashboard writes to it, the contexts subscribe to it, and the
 * public route never imports any of it.
 */

const WORKSPACE_KEY = "legionone_active_workspace_v1";

type Listener = () => void;

const listeners = new Set<Listener>();
const issueListeners = new Set<Listener>();

/** `undefined` means "not read yet" — the stored value is read lazily. */
let cachedWorkspaceId: string | null | undefined;
let cachedIssue: SyncIssue | null = null;

/**
 * A write that did not reach the backend.
 *
 * The dashboard shows these — a failed write is never swallowed, because
 * a silent failure used to cost the marketer a campaign.
 */
export interface SyncIssue {
  /** Which collection failed — "settlements", "campaigns", … */
  scope: string;
  /** The reason, as shown to the marketer. */
  message: string;
  /** ISO timestamp of the failure. */
  at: string;
}

const readStored = (): string | null => {
  try {
    const raw = window.localStorage.getItem(WORKSPACE_KEY);
    return raw && raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
};

const getWorkspaceSnapshot = (): string | null => {
  if (cachedWorkspaceId === undefined) cachedWorkspaceId = readStored();
  return cachedWorkspaceId;
};

const getIssueSnapshot = (): SyncIssue | null => cachedIssue;

const subscribeWorkspace = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const subscribeIssue = (listener: Listener): (() => void) => {
  issueListeners.add(listener);
  return () => {
    issueListeners.delete(listener);
  };
};

/** The workspace the dashboard is currently scoped to, or null. */
export const getActiveWorkspaceId = (): string | null => getWorkspaceSnapshot();

/**
 * Points the dashboard at a workspace (or clears it).
 *
 * The value is persisted so a reload keeps the marketer in the same
 * workspace; it is cleared on sign-out and whenever the stored workspace
 * is not one the signed-in user actually belongs to.
 */
export const writeActiveWorkspaceId = (workspaceId: string | null): void => {
  if (getWorkspaceSnapshot() === workspaceId) return;
  cachedWorkspaceId = workspaceId;
  try {
    if (workspaceId) window.localStorage.setItem(WORKSPACE_KEY, workspaceId);
    else window.localStorage.removeItem(WORKSPACE_KEY);
  } catch {
    /* storage unavailable — the session still works in memory */
  }
  for (const listener of listeners) listener();
};

/** Subscribes to the active workspace id. */
export const useActiveWorkspaceId = (): string | null =>
  useSyncExternalStore(subscribeWorkspace, getWorkspaceSnapshot, () => null);

/** Records a failed write so the dashboard can show it. */
export const reportSyncIssue = (scope: string, message: string): void => {
  cachedIssue = { scope, message, at: new Date().toISOString() };
  for (const listener of issueListeners) listener();
};

/** Clears the last reported write failure. */
export const clearSyncIssue = (): void => {
  if (!cachedIssue) return;
  cachedIssue = null;
  for (const listener of issueListeners) listener();
};

/** Subscribes to the last reported write failure. */
export const useSyncIssue = (): SyncIssue | null =>
  useSyncExternalStore(subscribeIssue, getIssueSnapshot, () => null);
