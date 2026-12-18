import { useEffect, useId, useMemo, useState } from "react";
import { Check, Search, UserPlus, X } from "lucide-react";
import { useApplications } from "@/context/ApplicationsContext";
import { useKol } from "@/context/KolContext";
import { formatFollowers } from "@/data/seedKols";
import type { OutreachTier } from "@/types";

interface InviteKolDialogProps {
  campaignId: number;
  onClose: () => void;
}

/**
 * Put existing CRM creators onto a campaign pipeline.
 *
 * The point is to stop re-typing the same person per campaign: pick them from
 * the depot, choose whether this is a paid or seeding collaboration, and the
 * invitation (with its magic confirm link) is created for each one.
 */
const InviteKolDialog = ({ campaignId, onClose }: InviteKolDialogProps) => {
  const { kols } = useKol();
  const { applications, inviteKolToCampaign } = useApplications();
  const uid = useId();
  const [search, setSearch] = useState("");
  const [list, setList] = useState("All");
  const [tier, setTier] = useState<OutreachTier>("paid");
  const [selected, setSelected] = useState<number[]>([]);
  const [summary, setSummary] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const lists = useMemo(
    () => Array.from(new Set(kols.flatMap((kol) => kol.lists ?? []))).sort(),
    [kols],
  );

  const invitedIds = useMemo(
    () =>
      new Set(
        applications
          .filter((application) => application.campaignId === campaignId)
          .filter((application) => application.status !== "Rejected")
          .map((application) => application.kolId),
      ),
    [applications, campaignId],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return kols.filter((kol) => {
      const matchList = list === "All" || (kol.lists ?? []).includes(list);
      const matchSearch =
        q.length === 0 ||
        kol.name.toLowerCase().includes(q) ||
        kol.handle.toLowerCase().includes(q);
      return matchList && matchSearch;
    });
  }, [kols, list, search]);

  const toggle = (kolId: number) => {
    setSelected((prev) =>
      prev.includes(kolId) ? prev.filter((id) => id !== kolId) : [...prev, kolId],
    );
  };

  const submit = () => {
    let created = 0;
    let already = 0;
    for (const kolId of selected) {
      const result = inviteKolToCampaign({ campaignId, kolId, outreachTier: tier });
      if (invitedIds.has(kolId)) already += 1;
      else created += result ? 1 : 0;
    }
    setSummary(
      "Invited " + created + " creator" + (created === 1 ? "" : "s") +
        (already > 0 ? ", " + already + " already on this campaign." : "."),
    );
    setSelected([]);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={uid + "-title"}
        className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between flex-shrink-0">
          <div>
            <h3 id={uid + "-title"} className="text-lg font-bold text-slate-800 flex items-center gap-2">
              <UserPlus size={18} /> Invite KOLs
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Pull creators straight from the CRM onto this campaign.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-6 py-3 border-b border-slate-100 space-y-3 flex-shrink-0">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name or handle..."
              aria-label="Search creators"
              className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
            />
          </div>

          {lists.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 items-center">
              <span className="text-[10px] font-semibold text-slate-500 uppercase mr-1">List:</span>
              {["All", ...lists].map((entry) => {
                const active = list === entry;
                return (
                  <button
                    key={entry}
                    type="button"
                    onClick={() => setList(entry)}
                    className={
                      "px-2.5 py-1 rounded-full border text-xs font-medium " +
                      (active
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50")
                    }
                  >
                    {entry}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="flex gap-2">
            {(["paid", "seeding"] as OutreachTier[]).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setTier(option)}
                aria-pressed={tier === option}
                className={
                  "flex-1 px-3 py-2 rounded-lg text-xs font-medium border " +
                  (tier === option
                    ? "bg-white border-slate-900 text-slate-900 ring-1 ring-slate-900"
                    : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50")
                }
              >
                {option === "paid" ? "Paid KOL" : "Free KOC / Seeding"}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-auto scrollbar-thin p-6">
          {visible.length === 0 ? (
            <p className="text-sm text-slate-500">No creators match this search.</p>
          ) : (
            <ul className="space-y-1.5">
              {visible.map((kol) => {
                const invited = invitedIds.has(kol.id);
                const checked = selected.includes(kol.id);
                return (
                  <li key={kol.id}>
                    <button
                      type="button"
                      onClick={() => (invited ? undefined : toggle(kol.id))}
                      disabled={invited}
                      aria-pressed={checked}
                      className={
                        "w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border text-left transition-colors " +
                        (invited
                          ? "bg-slate-50 border-slate-100 opacity-70"
                          : checked
                            ? "bg-slate-900 border-slate-900 text-white"
                            : "bg-white border-slate-200 hover:bg-slate-50")
                      }
                    >
                      <span
                        className={
                          "w-5 h-5 rounded border flex items-center justify-center flex-shrink-0 " +
                          (checked && !invited
                            ? "bg-white border-white text-slate-900"
                            : "border-slate-300 text-transparent")
                        }
                      >
                        <Check size={12} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium truncate">{kol.name}</span>
                        <span
                          className={
                            "block text-xs truncate " +
                            (checked && !invited ? "text-slate-300" : "text-slate-500")
                          }
                        >
                          @{kol.handle} · {kol.primaryPlatform} · {formatFollowers(kol.followers)}
                        </span>
                      </span>
                      {invited ? (
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex-shrink-0">
                          Invited
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="min-w-0">
            {summary ? (
              <p className="text-xs text-emerald-700">{summary}</p>
            ) : (
              <p className="text-xs text-slate-500">{selected.length} selected</p>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              Done
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={selected.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              <UserPlus size={14} /> Invite selected
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default InviteKolDialog;
