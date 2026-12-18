import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronRight, Copy, ExternalLink, Link2, MessageCircle } from "lucide-react";
import PlatformBadge from "@/components/shared/PlatformBadge";
import { useApplications } from "@/context/ApplicationsContext";
import { useAuth } from "@/context/AuthContext";
import { useKol } from "@/context/KolContext";
import { useMessageTemplates } from "@/components/shared/MessageTemplatesProvider";
import { buildMessageVars, renderTemplate } from "@/data/messageTemplates";
import { formatFollowers } from "@/data/seedKols";
import { findStore } from "@/data/stores";
import {
  STAGE_LABELS,
  nextPipelineStage,
  scopeForStatus,
  stageNote,
  whatsappLink,
} from "@/components/shared/workflow";
import { magicConfirmUrl } from "@/utils/magicLink";
import { socialProfileUrl } from "@/utils/kolUrl";
import type { Application, ApplicationStatus, Campaign, MessageScope } from "@/types";

/**
 * The cockpit: every participant in one screen.
 *
 * The pipeline board answers "where is everyone"; this answers "what do I do
 * next, right now" — copy the outreach and open the profile, send WhatsApp,
 * copy the magic link or read the confirmation back, without opening a
 * drawer. Deep edits still live in the application drawer, one click away.
 *
 * Built as cards, not a <table>: a marketer working a retainer list on a
 * phone at 390px must never scroll sideways to reach an action.
 */

const SENT_BY = "Marketing Admin";

/** A compact status pill — the shared badge speaks campaign statuses only. */
const statusStyles: Record<ApplicationStatus, string> = {
  New: "bg-blue-50 text-blue-700 border-blue-200",
  Reviewing: "bg-indigo-50 text-indigo-700 border-indigo-200",
  Approved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  "Product Ready": "bg-teal-50 text-teal-700 border-teal-200",
  "Picked Up": "bg-cyan-50 text-cyan-700 border-cyan-200",
  "Brief Sent": "bg-violet-50 text-violet-700 border-violet-200",
  "Content Live": "bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200",
  Completed: "bg-slate-100 text-slate-700 border-slate-200",
  Rejected: "bg-rose-50 text-rose-700 border-rose-200",
};

const actionClass =
  "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 text-[11px] font-medium whitespace-nowrap";

interface CampaignCockpitTableProps {
  campaign: Campaign;
}

const CampaignCockpitTable = ({ campaign }: CampaignCockpitTableProps) => {
  const { applications, updateStatus, logMessage } = useApplications();
  const { getById: getKolById, touchLastContacted } = useKol();
  const { templates } = useMessageTemplates();
  const { brandName, workspaceStores } = useAuth();
  const [copied, setCopied] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      applications
        .filter((application) => application.campaignId === campaign.id)
        .sort((a, b) => a.appliedAt.localeCompare(b.appliedAt)),
    [applications, campaign.id],
  );

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      // Clipboard unavailable (an insecure context, typically) — the buttons
      // stay harmless and the record is still editable in the drawer.
    }
  };

  /**
   * Which message this row sends.
   *
   * New and Reviewing both still use the invite copy for the creator's tier —
   * a creator being chased is still being invited. Approved-but-unconfirmed
   * is the moment the delivery question goes out; every later stage follows
   * the pipeline.
   */
  const scopeFor = (application: Application): MessageScope => {
    if (application.status === "New" || application.status === "Reviewing") {
      return application.outreachTier === "seeding" ? "kol_invite_seeding" : "kol_invite_paid";
    }
    if (application.status === "Approved" && !application.confirmedAt) {
      return "kol_confirm_logistics";
    }
    return scopeForStatus(application.status, application.outreachTier);
  };

  const messageFor = (application: Application): { templateId: string; body: string } => {
    const scope = scopeFor(application);
    const template =
      templates.find((entry) => entry.scope === scope && entry.isDefault) ??
      templates.find((entry) => entry.scope === scope);
    if (!template) return { templateId: "", body: "" };
    const kol = getKolById(application.kolId);
    const vars = buildMessageVars({
      application,
      kol,
      campaign,
      brandName,
      stores: workspaceStores,
    });
    return {
      templateId: template.id,
      body: renderTemplate(template.body, {
        ...vars,
        stage_note: stageNote(application.status),
      }),
    };
  };

  const log = (
    application: Application,
    channel: "copy" | "whatsapp",
    recipient: string,
    body: string,
    templateId: string,
  ) => {
    if (!templateId) return;
    logMessage({
      templateId,
      applicationId: application.id,
      recipient,
      channel,
      renderedBody: body,
      sentBy: SENT_BY,
    });
  };

  /** The one that replaces Notepad: copy, open the profile, stamp contact. */
  const copyAndOpen = async (application: Application) => {
    const kol = getKolById(application.kolId);
    if (!kol) return;
    const { templateId, body } = messageFor(application);
    await copyText(body, "social-" + application.id);
    log(application, "copy", kol.whatsapp || kol.email, body, templateId);
    window.open(
      socialProfileUrl(kol.primaryPlatform, kol.handle, kol.profileUrl),
      "_blank",
      "noopener",
    );
    touchLastContacted(kol.id);
    const scope = scopeFor(application);
    if (
      (scope === "kol_invite_paid" || scope === "kol_invite_seeding") &&
      application.status === "New"
    ) {
      updateStatus(application.id, "Reviewing");
    }
  };

  const sendWhatsApp = (application: Application) => {
    const kol = getKolById(application.kolId);
    if (!kol?.whatsapp) return;
    const { templateId, body } = messageFor(application);
    window.open(whatsappLink(kol.whatsapp, body), "_blank", "noopener");
    log(application, "whatsapp", kol.whatsapp, body, templateId);
  };

  const copyMagicLink = async (application: Application) => {
    await copyText(magicConfirmUrl(application.confirmToken ?? ""), "magic-" + application.id);
  };

  const storeName = (id: string | undefined): string => {
    if (!id) return "";
    return workspaceStores.find((store) => store.id === id)?.name ?? findStore(id)?.name ?? id;
  };

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-center">
        <p className="text-sm text-slate-500">
          Nobody is on this campaign yet. Use <span className="font-medium">Invite KOLs</span> to
          pull creators straight from the CRM.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="hidden md:grid md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1.2fr)] gap-3 px-4 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
        <span>Creator</span>
        <span>Status</span>
        <span>Outreach · logistics</span>
        <span className="text-right">Post · details</span>
      </div>

      {rows.map((application) => {
        const kol = getKolById(application.kolId);
        const next = nextPipelineStage(application.status);
        const confirmed = Boolean(application.confirmedAt);
        const courier = application.fulfillmentMethod === "courier";
        const seeding = application.outreachTier === "seeding";
        // One line the marketer can read at a glance: how the product is going out.
        const fulfilment = courier
          ? [
              "Courier",
              application.shippingRecipient,
              application.shippingPhone,
              application.shippingAddress,
            ]
              .filter(Boolean)
              .join(" · ")
          : ["Pickup", storeName(application.pickupStoreId), application.pickupPreferredDate]
              .filter(Boolean)
              .join(" · ");

        return (
          <div
            key={application.id}
            className="rounded-xl border border-slate-200 bg-white p-3 md:px-4 md:py-3 md:grid md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1.2fr)] md:gap-3 md:items-center"
          >
            {/* Creator */}
            <div className="min-w-0 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-800 truncate">
                  {kol?.name ?? "Unknown creator"}
                </p>
                <p className="text-[11px] text-slate-500 truncate">
                  @{kol?.handle ?? "—"} · {formatFollowers(kol?.followers ?? 0)}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {kol ? <PlatformBadge platform={kol.primaryPlatform} /> : null}
                  <span
                    className={
                      "inline-flex items-center px-1.5 py-0.5 rounded-full border text-[10px] font-medium " +
                      (seeding
                        ? "bg-slate-50 text-slate-600 border-slate-200"
                        : "bg-amber-50 text-amber-700 border-amber-200")
                    }
                  >
                    {seeding ? "Seeding" : "Paid"}
                  </span>
                </div>
              </div>
            </div>

            {/* Status + advance */}
            <div className="mt-2 md:mt-0 flex flex-wrap items-center gap-2">
              <span
                className={
                  "inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap " +
                  statusStyles[application.status]
                }
              >
                {STAGE_LABELS[application.status]}
              </span>
              {next ? (
                <button
                  type="button"
                  onClick={() => updateStatus(application.id, next)}
                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded-md bg-slate-900 text-white hover:bg-slate-800 text-[11px] font-medium whitespace-nowrap"
                >
                  {application.status === "Rejected" ? "Reopen" : STAGE_LABELS[next]}
                  <ChevronRight size={11} />
                </button>
              ) : null}
            </div>

            {/* Outreach + logistics */}
            <div className="mt-2 md:mt-0 flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={() => void copyAndOpen(application)} className={actionClass}>
                <ExternalLink size={12} />
                {copied === "social-" + application.id ? "Copied" : "Copy & Open Social"}
              </button>
              <button
                type="button"
                onClick={() => sendWhatsApp(application)}
                disabled={!kol?.whatsapp}
                className={actionClass + " disabled:opacity-40"}
              >
                <MessageCircle size={12} /> WhatsApp
              </button>

              {confirmed ? (
                <span className="inline-flex items-start gap-1 max-w-full min-w-0">
                  <span className="inline-flex items-start gap-1 min-w-0 max-w-full px-2 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-medium break-words">
                    <Check size={12} className="mt-0.5 flex-shrink-0" />
                    <span className="min-w-0 break-words">{fulfilment}</span>
                  </span>
                  {application.confirmToken ? (
                    <button
                      type="button"
                      aria-label="Copy magic link"
                      title="Copy magic link"
                      onClick={() => void copyMagicLink(application)}
                      className={actionClass + " flex-shrink-0"}
                    >
                      {copied === "magic-" + application.id ? (
                        <Check size={12} className="text-emerald-600" />
                      ) : (
                        <Copy size={12} />
                      )}
                    </button>
                  ) : null}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void copyMagicLink(application)}
                  disabled={!application.confirmToken}
                  className={actionClass + " disabled:opacity-40"}
                >
                  <Link2 size={12} />
                  {copied === "magic-" + application.id ? "Link copied" : "Copy Magic Link"}
                </button>
              )}
            </div>

            {/* Post + details */}
            <div className="mt-2 md:mt-0 flex items-center justify-end gap-1.5">
              {application.postUrl ? (
                <a
                  href={application.postUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className={actionClass}
                >
                  <ExternalLink size={12} /> Post link
                </a>
              ) : null}
              <Link
                to={"/applications?app=" + application.id}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-[11px] font-semibold"
              >
                Details
              </Link>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default CampaignCockpitTable;
