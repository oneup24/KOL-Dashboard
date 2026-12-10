
import { AlertTriangle, X } from "lucide-react";
import { clearSyncIssue, useSyncIssue } from "@/lib/workspaceStore";

/**
 * Shows the last write that did not reach the backend.
 *
 * A failed write is never swallowed — the marketer has to be able to see
 * that a change did not save, which is exactly what a silent failure
 * used to cost them.
 */
const SupabaseSyncBanner = () => {
  const issue = useSyncIssue();
  if (!issue) return null;

  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
    >
      <AlertTriangle size={15} className="mt-0.5 flex-shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="font-medium">Some changes did not save</p>
        <p className="text-xs mt-0.5 break-words">
          {issue.scope}: {issue.message}
        </p>
      </div>
      <button
        type="button"
        onClick={clearSyncIssue}
        aria-label="Dismiss"
        className="p-1 rounded text-amber-500 hover:text-amber-800 hover:bg-amber-100 flex-shrink-0"
      >
        <X size={14} />
      </button>
    </div>
  );
};

export default SupabaseSyncBanner;
