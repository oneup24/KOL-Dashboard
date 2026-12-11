import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  ClipboardCopy,
  Loader2,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Wallet,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { useCommerce } from "@/context/CommerceContext";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import { askUltimatePa, loadDraftHistory, resolveAiDraft } from "@/services/ultimatePaApi";
import { formatHkd } from "@/utils/format";
import type { UltimatePaDraft, UltimatePaDraftStatus } from "@/types";

interface UltimatePADrawerProps {
  open: boolean;
  onClose: () => void;
}

/** The lead time given to a supplier bill the assistant drafts. */
const SUPPLIER_TERM_DAYS = 14;

const statusStyles: Record<UltimatePaDraftStatus, string> = {
  pending: "bg-amber-100 text-amber-700 border-amber-200",
  approved: "bg-emerald-100 text-emerald-700 border-emerald-200",
  rejected: "bg-slate-100 text-slate-600 border-slate-200",
};

const typeLabels: Record<UltimatePaDraft["type"], string> = {
  quotation_draft: "Quotation",
  overdue_reminder: "Overdue reminder",
  reorder_po: "Purchase order",
  boss_brief: "Brief",
};

const isoDateAfterDays = (days: number): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/**
 * The "+1" cross-pillar assistant.
 *
 * Reads CRM, commerce and the settlements ledger together, proposes one
 * concrete draft, and waits. Nothing here mutates anything until the boss
 * presses Approve — and approving a draft runs the ordinary context actions,
 * so it is subject to exactly the same rules as doing it by hand.
 */
const UltimatePADrawer = ({ open, onClose }: UltimatePADrawerProps) => {
  const { activeWorkspaceId, session, workspaces } = useAuth();
  const { entities, getEntityById } = useCrmEntities();
  const { products, orders, createOrder } = useCommerce();
  const { settlements, createSettlement } = useSettlements();

  const [prompt, setPrompt] = useState<string>("");
  const [draft, setDraft] = useState<UltimatePaDraft | null>(null);
  const [history, setHistory] = useState<UltimatePaDraft[]>([]);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ message: string; to: string; label: string } | null>(
    null,
  );

  const workspaceName = useMemo(
    () => workspaces.find((workspace) => workspace.id === activeWorkspaceId)?.name ?? "",
    [workspaces, activeWorkspaceId],
  );

  const userId = session?.user?.id;

  const refreshHistory = useCallback(() => {
    void loadDraftHistory(activeWorkspaceId).then((drafts) => setHistory(drafts));
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (!open) return;
    refreshHistory();
  }, [open, refreshHistory]);

  // Escape closes the drawer, like every other overlay here.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  /** The presets carry real identifiers from the workspace where possible. */
  const presets = useMemo(() => {
    const sku = products.find((product) => product.sku === "SKU-B205")?.sku ??
      products.find((product) => product.status === "active")?.sku ??
      "";
    const client =
      entities.find((entity) => entity.type === "client" && entity.status === "active")?.name ??
      "立信設計";
    return [
      {
        id: "overdue",
        label: "Largest overdue & stock check",
        icon: Wallet,
        prompt: "Which overdue invoice is largest & do we have stock?",
      },
      {
        id: "quote",
        label: "Draft quote from WhatsApp",
        icon: Send,
        prompt: "Draft quote: " + client + " 200 units " + sku,
      },
      {
        id: "brief",
        label: "End-of-day boss brief",
        icon: Building2,
        prompt: "End-of-Day Boss Cashflow & Payroll Brief",
      },
    ];
  }, [products, entities]);

  const runAsk = async (text: string) => {
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const outcome = await askUltimatePa({
        prompt: value,
        sourceChannel: "drawer",
        workspaceId: activeWorkspaceId,
        workspaceName,
        snapshot: { entities, products, orders, settlements },
      });
      setDraft(outcome.draft);
      refreshHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ultimate PA could not answer.");
    } finally {
      setBusy(false);
    }
  };

  /**
   * Carries out what the draft proposed, then records the decision.
   *
   * The draft is only a proposal: this is the point where it becomes an order
   * or a supplier bill, and it happens through the normal contexts so the
   * same validation, stock checks and permissions apply.
   */
  const approve = async () => {
    if (!draft || busy) return;
    setBusy(true);
    setError(null);
    try {
      let message = "";
      let to = "/commerce";
      let label = "Open Commerce";

      if (draft.type === "quotation_draft") {
        const payload = draft.payload;
        if (!payload.clientEntityId) throw new Error("This draft has no CRM client to quote.");
        if (payload.lines.length === 0) throw new Error("This draft has no SKU line to quote.");
        const order = createOrder({
          orderType: "quotation",
          clientEntityId: payload.clientEntityId,
          clientName: payload.clientName,
          warehouseId: payload.warehouseId,
          lines: payload.lines,
          notes: payload.notes,
        });
        message = "Quotation " + order.id + " created. Confirm it in Commerce to take the stock.";
      } else if (draft.type === "reorder_po") {
        const payload = draft.payload;
        if (payload.lines.length === 0) throw new Error("Nothing is below its threshold to restock.");
        // A draft drafted elsewhere may name no supplier; the first active
        // one is a better default than refusing to raise the bill.
        const supplier =
          getEntityById(payload.supplierEntityId) ??
          entities.find(
            (entity) => entity.type === "supplier" && entity.status === "active",
          );
        if (!supplier) throw new Error("This draft has no supplier on file to bill.");
        const amount = payload.lines.reduce(
          (sum, line) => sum + line.quantity * line.unitCostHkd,
          0,
        );
        const bill = createSettlement({
          category: "supplier_bill",
          entityType: "supplier",
          entityId: supplier.id,
          entityName: supplier.name,
          description: payload.description,
          amountHkd: Math.round(amount * 100) / 100,
          dueDate: isoDateAfterDays(SUPPLIER_TERM_DAYS),
          notes: "Drafted by Ultimate PA from low-stock SKUs.",
        });
        message = "Supplier bill " + bill.id + " drafted. Approve and lock it in Settlements.";
        to = "/settlements";
        label = "Open Settlements";
      } else if (draft.type === "overdue_reminder") {
        const payload = draft.payload;
        if (!payload.message) throw new Error("There is no overdue invoice to chase.");
        if (payload.whatsapp) {
          window.open(payload.whatsapp, "_blank", "noopener,noreferrer");
          message = "WhatsApp opened with the reminder to " + payload.entityName + ".";
        } else {
          try {
            await navigator.clipboard.writeText(payload.message);
            message = "Reminder copied — no WhatsApp number on file for " + payload.entityName + ".";
          } catch {
            message = "No WhatsApp number on file, and the clipboard was blocked.";
          }
        }
        to = "/settlements";
        label = "Open Settlements";
      } else {
        message = "Brief acknowledged. Nothing to execute — the numbers are in the findings.";
        to = "/overview";
        label = "Open Overview";
      }

      await resolveAiDraft(draft.id, "approved", userId);
      setResult({ message, to, label });
      setDraft(null);
      setPrompt("");
      refreshHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The draft could not be executed.");
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    if (!draft || busy) return;
    setBusy(true);
    setError(null);
    try {
      await resolveAiDraft(draft.id, "rejected", userId);
      setResult({ message: "Draft rejected. No ledger, order or stock was touched.", to: "", label: "" });
      setDraft(null);
      setPrompt("");
      refreshHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The draft could not be rejected.");
    } finally {
      setBusy(false);
    }
  };

  const copyMessage = async () => {
    if (draft?.type !== "overdue_reminder" || !draft.payload.message) return;
    try {
      await navigator.clipboard.writeText(draft.payload.message);
      setResult({ message: "Reminder copied to the clipboard.", to: "", label: "" });
    } catch {
      setError("The clipboard is blocked in this browser.");
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close Ultimate PA"
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
      />

      <aside className="relative w-full sm:max-w-lg h-full bg-white shadow-2xl flex flex-col">
        <div className="flex items-start justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-start gap-3">
            <span className="p-2 rounded-lg bg-slate-900 text-white">
              <Sparkles size={18} />
            </span>
            <div>
              <h2 className="text-lg font-bold text-slate-800 leading-none">Ultimate PA</h2>
              <p className="text-xs text-slate-500 mt-1">
                Cross-pillar assistant. AI drafts. You approve.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-slate-400 hover:text-slate-600"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div>
            <p className="text-xs font-medium text-slate-600 mb-2">One-click asks</p>
            <div className="grid grid-cols-1 gap-2">
              {presets.map((preset) => {
                const Icon = preset.icon;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPrompt(preset.prompt);
                      void runAsk(preset.prompt);
                    }}
                    className="flex items-start gap-2 text-left px-3 py-2 border border-slate-200 rounded-lg text-sm text-slate-700 hover:border-slate-400 disabled:opacity-50"
                  >
                    <Icon size={16} className="mt-0.5 flex-shrink-0 text-slate-500" />
                    <span>
                      <span className="block font-medium">{preset.label}</span>
                      <span className="block text-xs text-slate-500">{preset.prompt}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="ultimate-pa-prompt"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              Or type / paste a WhatsApp order message
            </label>
            <textarea
              id="ultimate-pa-prompt"
              rows={3}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="e.g. 客戶想要 30 個 SKU-A102，下星期送"
              className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
            />
            <button
              type="button"
              disabled={busy || prompt.trim().length === 0}
              onClick={() => void runAsk(prompt)}
              className="mt-2 inline-flex items-center justify-center gap-2 w-full px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 disabled:opacity-40"
            >
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
              Ask Ultimate PA
            </button>
          </div>

          {error ? (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
              <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {result ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              <div className="flex items-start gap-2">
                <BadgeCheck size={16} className="mt-0.5 flex-shrink-0" />
                <span>{result.message}</span>
              </div>
              {result.to ? (
                <Link
                  to={result.to}
                  onClick={onClose}
                  className="inline-block mt-2 text-xs font-medium text-emerald-900 underline"
                >
                  {result.label}
                </Link>
              ) : null}
            </div>
          ) : null}

          {draft ? (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">
                    {typeLabels[draft.type]}
                  </span>
                  <span
                    className={
                      "px-2.5 py-1 text-xs font-medium rounded-full border " +
                      statusStyles[draft.status]
                    }
                  >
                    {draft.status}
                  </span>
                </div>
                <p className="text-sm font-semibold text-slate-800 mt-1">{draft.title}</p>
                <p className="text-xs text-slate-600 mt-1">{draft.summary}</p>
              </div>

              <div className="px-4 py-3 space-y-2">
                {(
                  [
                    { key: "crm", label: "CRM", items: draft.findings.crm },
                    { key: "commerce", label: "Commerce", items: draft.findings.commerce },
                    { key: "finance", label: "Finance", items: draft.findings.finance },
                  ] as const
                ).map((group) =>
                  group.items.length === 0 ? null : (
                    <div key={group.key}>
                      <p className="text-xs font-semibold text-slate-500">[{group.label}]</p>
                      <ul className="mt-0.5 space-y-0.5">
                        {group.items.map((item, index) => (
                          <li key={index} className="text-xs text-slate-700">
                            · {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ),
                )}

                {draft.type === "quotation_draft" && draft.payload.lines.length > 0 ? (
                  <div className="pt-1">
                    <p className="text-xs font-semibold text-slate-500">[Lines]</p>
                    <ul className="mt-0.5 space-y-0.5">
                      {draft.payload.lines.map((line) => (
                        <li key={line.sku} className="text-xs text-slate-700">
                          · {line.sku} × {String(line.quantity)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {draft.type === "reorder_po" && draft.payload.lines.length > 0 ? (
                  <div className="pt-1">
                    <p className="text-xs font-semibold text-slate-500">[Lines]</p>
                    <ul className="mt-0.5 space-y-0.5">
                      {draft.payload.lines.map((line) => (
                        <li key={line.sku} className="text-xs text-slate-700">
                          · {line.sku} × {String(line.quantity)} at {formatHkd(line.unitCostHkd)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {draft.type === "overdue_reminder" && draft.payload.message ? (
                  <div className="pt-1">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-slate-500">[Reminder]</p>
                      <button
                        type="button"
                        onClick={() => void copyMessage()}
                        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
                      >
                        <ClipboardCopy size={12} />
                        Copy
                      </button>
                    </div>
                    <pre className="mt-1 whitespace-pre-wrap text-xs text-slate-700 bg-slate-50 border border-slate-100 rounded-lg p-2">
                      {draft.payload.message}
                    </pre>
                  </div>
                ) : null}

                {draft.type === "boss_brief" && draft.payload.text ? (
                  <pre className="whitespace-pre-wrap text-xs text-slate-700 bg-slate-50 border border-slate-100 rounded-lg p-2">
                    {draft.payload.text}
                  </pre>
                ) : null}
              </div>

              <div className="sticky bottom-0 px-4 py-3 border-t border-slate-200/80 bg-white">
                <p className="text-xs font-medium text-slate-500 mb-2">AI drafts. You approve.</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void approve()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 disabled:opacity-50"
                  >
                    {busy ? <Loader2 size={15} className="animate-spin" /> : <ThumbsUp size={15} />}
                    Approve &amp; Execute
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void reject()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-slate-200 text-slate-700 text-sm font-medium rounded-lg hover:border-slate-400 disabled:opacity-50"
                  >
                    <ThumbsDown size={15} />
                    Reject
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          <div>
            <p className="text-xs font-medium text-slate-600 mb-2">Recent drafts</p>
            {history.length === 0 ? (
              <p className="text-xs text-slate-500">
                No drafts yet. Anything asked here is kept for audit.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {history.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex items-start justify-between gap-2 border border-slate-100 rounded-lg px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-800 truncate">{entry.title}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {typeLabels[entry.type]} · {entry.createdAt.slice(0, 10)}
                      </p>
                    </div>
                    <span
                      className={
                        "px-2 py-0.5 text-xs font-medium rounded-full border flex-shrink-0 " +
                        statusStyles[entry.status]
                      }
                    >
                      {entry.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};

export default UltimatePADrawer;
