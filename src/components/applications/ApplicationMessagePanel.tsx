import { useMemo, useState } from "react";
import {
  Copy,
  ExternalLink,
  History,
  Link2,
  Mail,
  MessageCircle,
  MessageSquare,
  Send,
} from "lucide-react";
import { useApplications } from "@/context/ApplicationsContext";
import { useAuth } from "@/context/AuthContext";
import { useKol } from "@/context/KolContext";
import { useMessageTemplates } from "@/components/shared/MessageTemplatesProvider";
import { buildMessageVars, renderTemplate } from "@/data/messageTemplates";
import { scopeForStatus, stageNote, whatsappLink } from "@/components/shared/workflow";
import { magicConfirmUrl } from "@/utils/magicLink";
import { socialProfileUrl } from "@/utils/kolUrl";
import type {
  Application,
  Campaign,
  Kol,
  MessageChannel,
  MessageScope,
  MessageTemplate,
} from "@/types";

interface ApplicationMessagePanelProps {
  application: Application;
  kol: Kol | undefined;
  campaign: Campaign | undefined;
}

const SENT_BY = "Marketing Admin";

/** The scopes the cockpit actually writes to a creator. */
const COCKPIT_SCOPES: { scope: MessageScope; label: string }[] = [
  { scope: "kol_invite_paid", label: "Invite (Paid)" },
  { scope: "kol_invite_seeding", label: "Invite (Seeding)" },
  { scope: "kol_confirm_logistics", label: "Confirm + Magic Link" },
  { scope: "kol_pickup", label: "Pickup Ready" },
  { scope: "kol_brief", label: "Brief" },
  { scope: "kol_reminder", label: "Reminder" },
  { scope: "kol_denied", label: "Declined" },
];

/** Scopes that count as first contact — sending one moves New → Reviewing. */
const INVITE_SCOPES: MessageScope[] = ["kol_invite_paid", "kol_invite_seeding"];

const formatSentAt = (iso: string): string => {
  try {
    return new Date(iso).toLocaleString("en-GB", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
};

const channelLabel: Record<MessageChannel, string> = {
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  email: "Email",
  copy: "Clipboard",
};

const ApplicationMessagePanel = ({
  application,
  kol,
  campaign,
}: ApplicationMessagePanelProps) => {
  const { logMessage, messagesFor, updateStatus } = useApplications();
  const { brandName, workspaceStores } = useAuth();
  const { touchLastContacted } = useKol();
  const { templates, byScope } = useMessageTemplates();
  const [templateId, setTemplateId] = useState<string>("");
  const [scopeOverride, setScopeOverride] = useState<MessageScope | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  /*
   * Approved-but-not-confirmed is the moment the delivery question goes out,
   * so that is the default there. Everything else follows the stage.
   */
  const defaultScope: MessageScope =
    application.status === "Approved" && !application.confirmedAt
      ? "kol_confirm_logistics"
      : scopeForStatus(application.status, application.outreachTier);
  const scope = scopeOverride ?? defaultScope;

  const scoped: MessageTemplate[] = useMemo(() => byScope(scope), [byScope, scope]);

  const activeTemplate = useMemo(() => {
    const chosen = scoped.find((t) => t.id === templateId);
    return chosen ?? scoped.find((t) => t.isDefault) ?? scoped[0] ?? templates[0];
  }, [scoped, templateId, templates]);

  const rendered = useMemo(() => {
    if (!activeTemplate) return "";
    const vars = buildMessageVars({
      application,
      kol,
      campaign,
      brandName,
      stores: workspaceStores,
    });
    return renderTemplate(activeTemplate.body, { ...vars, stage_note: stageNote(application.status) });
  }, [activeTemplate, application, kol, campaign, brandName, workspaceStores]);

  const history = messagesFor(application.id);
  const confirmLink = application.confirmToken ? magicConfirmUrl(application.confirmToken) : "";

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      // clipboard unavailable — the text is still selectable in the block below
    }
  };

  const log = (channel: MessageChannel, recipient: string) => {
    if (!activeTemplate) return;
    logMessage({
      templateId: activeTemplate.id,
      applicationId: application.id,
      recipient,
      channel,
      renderedBody: rendered,
      sentBy: SENT_BY,
    });
  };

  const handleCopy = async () => {
    await copyText(rendered, "copy");
    log("copy", kol?.whatsapp ?? kol?.email ?? "");
  };

  const handleWhatsApp = () => {
    if (!kol?.whatsapp) return;
    window.open(whatsappLink(kol.whatsapp, rendered), "_blank", "noopener");
    log("whatsapp", kol.whatsapp);
  };

  const handleMessenger = async () => {
    await copyText(rendered, "messenger");
    log("messenger", kol?.email ?? kol?.whatsapp ?? "");
  };

  const handleEmail = async () => {
    await copyText(rendered, "email");
    log("email", kol?.email ?? "");
  };

  /**
   * The one that replaces Notepad: copy the message, open the creator profile,
   * and record that first contact happened so the pipeline stops saying New.
   */
  const handleCopyAndOpenSocial = async () => {
    if (!kol) return;
    await copyText(rendered, "social");
    log("copy", kol.whatsapp ?? kol.email ?? "");
    window.open(
      socialProfileUrl(kol.primaryPlatform, kol.handle, kol.profileUrl),
      "_blank",
      "noopener",
    );
    touchLastContacted(kol.id);
    if (INVITE_SCOPES.includes(scope) && application.status === "New") {
      updateStatus(application.id, "Reviewing");
    }
  };

  if (!activeTemplate) {
    return (
      <p className="text-sm text-slate-500">
        No message template is registered for this stage yet.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3">
        <div>
          <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1.5">
            Stage
          </p>
          <select
            value={scope}
            onChange={(e) => {
              setScopeOverride(e.target.value as MessageScope);
              setTemplateId("");
            }}
            aria-label="Message stage"
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
          >
            {COCKPIT_SCOPES.map((option) => (
              <option key={option.scope} value={option.scope}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1.5">
            Template
          </p>
          <select
            value={activeTemplate.id}
            onChange={(e) => setTemplateId(e.target.value)}
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
          >
            {scoped.length > 0 ? (
              scoped.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))
            ) : (
              <option value={activeTemplate.id}>{activeTemplate.name}</option>
            )}
          </select>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
          <pre className="text-xs text-slate-700 whitespace-pre-wrap break-words font-sans leading-relaxed max-h-64 overflow-auto scrollbar-thin">
            {rendered}
          </pre>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800"
          >
            <Copy size={14} /> {copied === "copy" ? "Copied" : "Copy message"}
          </button>
          <button
            type="button"
            onClick={handleCopyAndOpenSocial}
            disabled={!kol}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-indigo-600 text-white rounded-lg text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
          >
            <ExternalLink size={14} /> {copied === "social" ? "Copied — opening" : "Copy & Open Social"}
          </button>
          <button
            type="button"
            onClick={handleWhatsApp}
            disabled={!kol?.whatsapp}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
          >
            <MessageCircle size={14} /> Open in WhatsApp
          </button>
          {confirmLink ? (
            <button
              type="button"
              onClick={() => copyText(confirmLink, "magic")}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50"
            >
              <Link2 size={14} /> {copied === "magic" ? "Link copied" : "Copy Magic Link"}
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleMessenger}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50"
          >
            <MessageSquare size={14} /> {copied === "messenger" ? "Copied" : "Messenger (copy)"}
          </button>
          <button
            type="button"
            onClick={handleEmail}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50"
          >
            <Mail size={14} /> {copied === "email" ? "Copied" : "Email (copy)"}
          </button>
        </div>

        {!kol?.whatsapp ? (
          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            This KOL has no WhatsApp number on file — use the copy buttons instead.
          </p>
        ) : null}
      </div>

      <div>
        <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-2 flex items-center gap-1.5">
          <History size={12} /> Sent history
        </p>
        {history.length === 0 ? (
          <p className="text-xs text-slate-500">No messages logged for this application yet.</p>
        ) : (
          <ul className="space-y-2">
            {history.map((entry) => (
              <li key={entry.id} className="bg-white border border-slate-100 rounded-lg p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    {channelLabel[entry.channel]}
                  </span>
                  <span className="text-[10px] uppercase tracking-wider text-slate-400">
                    {formatSentAt(entry.sentAt)}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 truncate">
                  → {entry.recipient || "no recipient"}
                </p>
                <p className="text-xs text-slate-600 mt-1 line-clamp-2 whitespace-pre-wrap">
                  {entry.renderedBody}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="text-[10px] text-slate-400 flex items-center gap-1.5">
        <Send size={11} /> Every send is logged against the application for audit.
      </p>
    </div>
  );
};

export default ApplicationMessagePanel;
