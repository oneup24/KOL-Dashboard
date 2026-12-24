import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Eye, MessageSquare, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { useMessageTemplates } from "@/components/shared/MessageTemplatesProvider";
import { useAuth } from "@/context/AuthContext";
import { MESSAGE_VARIABLES, renderTemplate } from "@/data/messageTemplates";
import type { MessageChannel, MessageScope } from "@/types";

interface MessageTemplatesDialogProps {
  onClose: () => void;
}

/** Sample values used by the preview button. */
const SAMPLE_VARS: Record<string, string> = {
  brand_name: "Your Brand",
  kol_name: "Elena H.",
  handle: "@elena_styles",
  whatsapp: "+852 9123 4567",
  email: "elena.h@example.com",
  followers: "120,000",
  platform: "Instagram",
  niche: "Fashion, Lifestyle",
  campaign_name: "Summer Collection Launch",
  campaign_code: "SUM",
  requirements: "• Tag us in the caption\n• Use #SummerCollection",
  deliverables: "- 1× Reel on Instagram (60–90s)\n- 3× Story on Instagram",
  mandatory_tags: "#SummerCollection",
  disclosure: "#Advertisement",
  post_start: "2026-10-15",
  post_end: "2026-11-15",
  application_deadline: "2026-10-20",
  brief_url: "https://drive.google.com/summer-collection-2026-brief",
  product_name: "Pro Backpack — Sand",
  product_url: "https://example.com/products/pro-backpack-sand",
  variant: "Pro Backpack — Sand",
  promo_code: "SUM-001",
  discount: "10%",
  store_name: "Main Store",
  store_address: "Main Store Address",
  store_hours: "11:00 – 22:00",
  store_phone: "+852 2882 1218",
  ref: "APP-20261023-4F2A",
  manager_name: "Alice Wong",
  today: "2026-10-23",
  stage_note: "You are approved. We are preparing your product now.",
  confirm_link: "https://example.com/KOL-Dashboard/#/confirm/cfm-sample",
};

const scopeLabels: Record<MessageScope, string> = {
  sales_prepare: "Store prep",
  kol_invite_paid: "Invite — paid",
  kol_invite_seeding: "Invite — seeding",
  kol_confirm_logistics: "Confirm delivery",
  kol_approved: "KOL approved",
  kol_pickup: "KOL pickup",
  kol_brief: "KOL brief",
  kol_denied: "KOL declined",
  kol_reminder: "KOL reminder",
};

const SCOPE_OPTIONS: MessageScope[] = [
  "kol_invite_paid",
  "kol_invite_seeding",
  "kol_confirm_logistics",
  "kol_approved",
  "kol_pickup",
  "kol_brief",
  "kol_reminder",
  "kol_denied",
  "sales_prepare",
];

const CHANNEL_OPTIONS: MessageChannel[] = ["whatsapp", "messenger", "email", "copy"];

const MessageTemplatesDialog = ({ onClose }: MessageTemplatesDialogProps) => {
  const { templates, updateTemplateBody, addTemplate, deleteTemplate, resetTemplates } =
    useMessageTemplates();
  const { brandName, workspaceStores } = useAuth();
  const previewVars = useMemo<Record<string, string>>(() => {
    const primaryStore = workspaceStores[0];
    return {
      ...SAMPLE_VARS,
      brand_name: brandName.trim() || "Your Brand",
      store_name: primaryStore?.name || "Main Store",
      store_address: primaryStore?.address || "Main Store Address",
      store_hours: primaryStore?.hours || SAMPLE_VARS.store_hours,
      store_phone: primaryStore?.phone || SAMPLE_VARS.store_phone,
    };
  }, [brandName, workspaceStores]);
  const [selectedId, setSelectedId] = useState<string>(templates[0]?.id ?? "");
  const [draft, setDraft] = useState<string>("");
  const [preview, setPreview] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newScope, setNewScope] = useState<MessageScope>("kol_invite_paid");
  const [newChannel, setNewChannel] = useState<MessageChannel>("whatsapp");
  const [newBody, setNewBody] = useState("");
  const uid = useId();

  const selected = useMemo(
    () => templates.find((t) => t.id === selectedId) ?? templates[0],
    [templates, selectedId],
  );

  const groups = useMemo(() => {
    const map = new Map<string, typeof MESSAGE_VARIABLES>();
    for (const variable of MESSAGE_VARIABLES) {
      const list = map.get(variable.group) ?? [];
      list.push(variable);
      map.set(variable.group, list);
    }
    return Array.from(map.entries());
  }, []);

  const body = draft || selected?.body || "";

  // Unsaved work in the textarea — closing the dialog would throw it away.
  const dirty = draft !== "" && draft !== (selected?.body ?? "");

  /**
   * A long form of copy: closing it discards the edit, so the marketer is
   * asked to confirm first.
   */
  const requestClose = useCallback(() => {
    if (
      dirty &&
      !window.confirm("You have unsaved template changes. Discard them and close the dialog?")
    ) {
      return;
    }
    onClose();
  }, [dirty, onClose]);

  // Escape closes the dialog (with the same guard as the Done button).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        requestClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [requestClose]);

  const handleSave = () => {
    if (!selected) return;
    updateTemplateBody(selected.id, body);
    setDraft("");
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  const handleCreate = () => {
    if (!newName.trim() || !newBody.trim()) return;
    const created = addTemplate({
      name: newName,
      scope: newScope,
      channel: newChannel,
      body: newBody,
    });
    setSelectedId(created.id);
    setCreating(false);
    setNewName("");
    setNewBody("");
    setDraft("");
    setPreview(null);
  };

  const insertVariable = (key: string) => {
    if (creating) {
      setNewBody(newBody + (newBody ? "\n" : "") + "{{" + key + "}}");
      return;
    }
    setDraft(body + "\n{{" + key + "}}");
    setPreview(null);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      {/*
        No backdrop-click-to-close: the copy being edited is long and a
        stray click would silently discard it.
      */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={uid + "-title"}
        className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between flex-shrink-0">
          <div>
            <h3
              id={uid + "-title"}
              className="text-lg font-bold text-slate-800 flex items-center gap-2"
            >
              <MessageSquare size={18} /> Message templates
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Templates auto-fill campaign &amp; KOL variables and persist locally.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={requestClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-6 grid grid-cols-1 lg:grid-cols-[260px_1fr_260px] gap-6 scrollbar-thin">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-2">
              Templates
            </p>
            <ul className="space-y-1">
              {templates.map((t) => (
                <li key={t.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(t.id);
                      setDraft("");
                      setPreview(null);
                      setCreating(false);
                    }}
                    className={
                      "flex-1 min-w-0 text-left px-3 py-2 rounded-lg text-sm transition-colors " +
                      (selected?.id === t.id && !creating
                        ? "bg-slate-900 text-white"
                        : "text-slate-600 hover:bg-slate-100")
                    }
                  >
                    <span className="block font-medium truncate">{t.name}</span>
                    <span
                      className={
                        "block text-[10px] uppercase tracking-wider mt-0.5 " +
                        (selected?.id === t.id && !creating
                          ? "text-slate-300"
                          : "text-slate-400")
                      }
                    >
                      {scopeLabels[t.scope]} · {t.channel}
                    </span>
                  </button>
                  {t.isDefault ? null : (
                    <button
                      type="button"
                      aria-label={"Delete " + t.name}
                      onClick={() => {
                        if (window.confirm("Delete this custom template?")) {
                          deleteTemplate(t.id);
                          if (selectedId === t.id) setSelectedId("");
                        }
                      }}
                      className="p-1.5 rounded-md text-slate-300 hover:text-rose-600 hover:bg-rose-50 flex-shrink-0"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => {
                setCreating(true);
                setPreview(null);
                setDraft("");
              }}
              className="mt-3 inline-flex items-center gap-1.5 px-3 py-2 w-full justify-center bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50"
            >
              <Plus size={13} /> New template
            </button>

            <button
              type="button"
              onClick={resetTemplates}
              className="mt-3 inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800"
            >
              <RefreshCw size={12} /> Restore shipped copy
            </button>
          </div>

          <div>
            {creating ? (
              <>
                <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-2">
                  New template
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
                  <div className="sm:col-span-3">
                    <label
                      htmlFor={uid + "-new-name"}
                      className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
                    >
                      Name
                    </label>
                    <input
                      id={uid + "-new-name"}
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="Retainer renewal — Q1"
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={uid + "-new-scope"}
                      className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
                    >
                      Stage
                    </label>
                    <select
                      id={uid + "-new-scope"}
                      value={newScope}
                      onChange={(e) => setNewScope(e.target.value as MessageScope)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                    >
                      {SCOPE_OPTIONS.map((scope) => (
                        <option key={scope} value={scope}>
                          {scopeLabels[scope]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor={uid + "-new-channel"}
                      className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
                    >
                      Channel
                    </label>
                    <select
                      id={uid + "-new-channel"}
                      value={newChannel}
                      onChange={(e) => setNewChannel(e.target.value as MessageChannel)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                    >
                      {CHANNEL_OPTIONS.map((channel) => (
                        <option key={channel} value={channel}>
                          {channel}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <textarea
                  rows={12}
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                  placeholder="Hi {{kol_name}} …"
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-700 focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none resize-y leading-relaxed"
                />
                <div className="flex flex-wrap items-center gap-2 mt-3">
                  <button
                    type="button"
                    onClick={handleCreate}
                    disabled={!newName.trim() || !newBody.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Plus size={14} /> Create template
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreating(false);
                      setNewName("");
                      setNewBody("");
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : selected ? (
              <>
                <label
                  htmlFor={uid + "-body"}
                  className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-2"
                >
                  Body — {selected.name}
                </label>
                <textarea
                  id={uid + "-body"}
                  rows={16}
                  value={body}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setPreview(null);
                  }}
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-700 focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none resize-y leading-relaxed"
                />
                <div className="flex flex-wrap items-center gap-2 mt-3">
                  <button
                    type="button"
                    onClick={handleSave}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800"
                  >
                    <Save size={14} /> {saved ? "Saved" : "Save template"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreview(renderTemplate(body, previewVars))}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50"
                  >
                    <Eye size={14} /> Preview
                  </button>
                </div>

                {preview !== null ? (
                  <div className="mt-4">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-2">
                      Preview (live workspace data where available)
                    </p>
                    <pre className="text-xs text-slate-700 whitespace-pre-wrap break-words font-sans leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3">
                      {preview}
                    </pre>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-sm text-slate-500">
                Select a template, or create one for this client.
              </p>
            )}
          </div>

          <div>
            <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-2">
              Variables
            </p>
            <div className="space-y-4">
              {groups.map(([group, variables]) => (
                <div key={group}>
                  <p className="text-xs font-semibold text-slate-600 mb-1.5">{group}</p>
                  <ul className="space-y-1">
                    {variables.map((v) => (
                      <li key={v.key}>
                        <button
                          type="button"
                          onClick={() => insertVariable(v.key)}
                          className="w-full text-left hover:bg-slate-50 rounded px-1.5 py-1 transition-colors"
                        >
                          <span className="block font-mono text-[11px] text-slate-700">
                            {"{{" + v.key + "}}"}
                          </span>
                          <span className="block text-[10px] text-slate-400">{v.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/60 flex justify-end flex-shrink-0">
          <button
            type="button"
            onClick={requestClose}
            className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export default MessageTemplatesDialog;
