import { ExternalLink, History, Mail, MessageCircle, Pencil, Save, Trash2, X } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import InitialsAvatar from "@/components/shared/InitialsAvatar";
import PlatformBadge from "@/components/shared/PlatformBadge";
import StatusBadge from "@/components/shared/StatusBadge";
import { formatFollowers, normaliseHandle, parseFollowerCount } from "@/data/seedKols";
import { useCampaigns } from "@/context/CampaignsContext";
import { useKol } from "@/context/KolContext";
import { formatRateCard } from "@/utils/format";
import { hasNegativeNumber, validateRateCardInput } from "@/utils/inputValidation";
import { displayKolEr } from "@/utils/kolMetrics";
import type { Kol, KolTier, Platform } from "@/types";

interface KolProfileDialogProps {
  kol: Kol;
  onClose: () => void;
}

const platformOptions: Platform[] = [
  "Instagram",
  "Facebook",
  "Threads",
  "TikTok",
  "Xiaohongshu",
  "YouTube",
];
const tierOptions: KolTier[] = ["Nano", "Micro", "Mid", "Macro", "Mega"];

const sourceLabels: Record<Kol["source"], string> = {
  fb_group: "FB group",
  referral: "Referral",
  inbound: "Inbound",
  event: "Event",
  other: "Other",
};

interface CoreForm {
  name: string;
  handle: string;
  platform: Platform;
  followers: string;
  rateCard: string;
  whatsapp: string;
  email: string;
  niches: string;
  tier: KolTier;
  notes: string;
}

interface CoreErrors {
  name?: string;
  handle?: string;
  followers?: string;
  rateCard?: string;
}

const coreFormFrom = (kol: Kol): CoreForm => ({
  name: kol.name,
  handle: kol.handle,
  platform: kol.primaryPlatform,
  followers: String(kol.followers),
  rateCard: formatRateCard(kol.rateCard),
  whatsapp: kol.whatsapp,
  email: kol.email,
  niches: kol.niches.join(", "),
  tier: kol.tier,
  notes: kol.notes ?? "",
});

const KolProfileDialog = ({ kol, onClose }: KolProfileDialogProps) => {
  const { getById: getCampaignById } = useCampaigns();
  const { updateKol, deleteKol, findByHandle } = useKol();
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [coreForm, setCoreForm] = useState<CoreForm>(() => coreFormFrom(kol));
  const [coreErrors, setCoreErrors] = useState<CoreErrors>({});
  const [savedCore, setSavedCore] = useState(false);
  const [ops, setOps] = useState({
    lists: (kol.lists ?? []).join(", "),
    profileUrl: kol.profileUrl ?? "",
    shippingAddress: kol.shippingAddress ?? "",
    avgRevisions: String(kol.reliability?.avgRevisions ?? 0),
  });
  const [savedOps, setSavedOps] = useState(false);

  const startEdit = () => {
    setCoreForm(coreFormFrom(kol));
    setCoreErrors({});
    setSavedCore(false);
    setDeleteConfirm(false);
    setEditing(true);
  };

  const updateCore = <K extends keyof CoreForm>(key: K, value: CoreForm[K]) => {
    setCoreForm((prev) => ({ ...prev, [key]: value }));
    if (key === "name" || key === "handle" || key === "followers" || key === "rateCard") {
      const fieldKey = key as keyof CoreErrors;
      setCoreErrors((prev) => (prev[fieldKey] ? { ...prev, [fieldKey]: undefined } : prev));
    }
  };

  const handleCoreSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors: CoreErrors = {};
    const name = coreForm.name.trim();
    if (!name) errors.name = "Name is required.";
    const handle = normaliseHandle(coreForm.handle);
    if (!handle) {
      errors.handle = "Handle is required.";
    } else {
      const duplicate = findByHandle(handle);
      if (duplicate && duplicate.id !== kol.id) {
        errors.handle = "This handle is already in the CRM.";
      }
    }
    if (hasNegativeNumber(coreForm.followers)) {
      errors.followers = "Followers cannot be negative.";
    }
    const rateCardError = validateRateCardInput(coreForm.rateCard);
    if (rateCardError) errors.rateCard = rateCardError;

    if (errors.name || errors.handle || errors.followers || errors.rateCard) {
      setCoreErrors(errors);
      return;
    }

    const platform = coreForm.platform;
    updateKol(kol.id, {
      name,
      handle,
      primaryPlatform: platform,
      platforms: [
        platform,
        ...kol.platforms.filter(
          (candidate) => candidate !== kol.primaryPlatform && candidate !== platform,
        ),
      ],
      followers: parseFollowerCount(coreForm.followers),
      rateCard: formatRateCard(coreForm.rateCard),
      whatsapp: coreForm.whatsapp.trim(),
      email: coreForm.email.trim(),
      niches: coreForm.niches
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean),
      tier: coreForm.tier,
      notes: coreForm.notes.trim() || undefined,
    });
    setCoreErrors({});
    setEditing(false);
    setSavedCore(true);
    setTimeout(() => setSavedCore(false), 1500);
  };

  const handleDelete = () => {
    deleteKol(kol.id);
    onClose();
  };

  /*
   * Every control in this section is editable, so every one of them is in the
   * patch — the lesson from PB-003.
   */
  const saveOps = () => {
    const revisions = Number(ops.avgRevisions);
    updateKol(kol.id, {
      lists: ops.lists
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean),
      profileUrl: ops.profileUrl.trim() || undefined,
      shippingAddress: ops.shippingAddress.trim() || undefined,
      reliability: {
        onTimeCount: kol.reliability?.onTimeCount ?? 0,
        lateCount: kol.reliability?.lateCount ?? 0,
        avgRevisions: Number.isFinite(revisions) ? revisions : 0,
      },
    });
    setSavedOps(true);
    setTimeout(() => setSavedOps(false), 1500);
  };

  const bump = (key: "onTimeCount" | "lateCount") => {
    const current = kol.reliability ?? { onTimeCount: 0, lateCount: 0, avgRevisions: 0 };
    updateKol(kol.id, { reliability: { ...current, [key]: current[key] + 1 } });
  };

  // Escape closes the dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-4 min-w-0">
            <InitialsAvatar name={kol.name} src={kol.avatar} className="w-14 h-14" />
            <div className="min-w-0">
              <h3 id={`${uid}-title`} className="text-lg font-bold text-slate-800 truncate">
                {kol.name}
              </h3>
              <p className="text-xs text-slate-500">@{kol.handle}</p>
              <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                <StatusBadge status={kol.status} />
                <PlatformBadge platform={kol.primaryPlatform} />
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            {!editing ? (
              <button
                type="button"
                onClick={startEdit}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
              >
                <Pencil size={13} /> Edit Core Profile
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setDeleteConfirm(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-rose-200 bg-white text-rose-600 text-xs font-medium hover:bg-rose-50"
            >
              <Trash2 size={13} /> Delete KOL
            </button>
            <button
              type="button"
              aria-label="Close dialog"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-6 space-y-6 scrollbar-thin">
          {deleteConfirm ? (
            <div
              role="alertdialog"
              aria-label="Confirm delete KOL"
              className="rounded-xl border border-rose-200 bg-rose-50 p-4"
            >
              <p className="text-sm font-semibold text-rose-800">
                {`Delete ${kol.name}? This cannot be undone.`}
              </p>
              <p className="text-xs text-rose-600 mt-1">
                This permanently removes the creator from the KOL database.
              </p>
              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteConfirm(false)}
                  className="px-3 py-1.5 rounded-md border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  className="px-3 py-1.5 rounded-md bg-rose-600 text-white text-xs font-medium hover:bg-rose-700"
                >
                  Delete KOL
                </button>
              </div>
            </div>
          ) : null}

          {savedCore ? (
            <p
              role="status"
              className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2"
            >
              Core profile updated.
            </p>
          ) : null}

          {editing ? (
            <form onSubmit={handleCoreSubmit} noValidate className="border border-slate-200 rounded-lg p-4">
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-3">
                Edit core profile
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <CoreField
                  id={uid + "-edit-name"}
                  label="Name"
                  value={coreForm.name}
                  onChange={(value) => updateCore("name", value)}
                  error={coreErrors.name}
                  placeholder="Jane Wong"
                />
                <CoreField
                  id={uid + "-edit-handle"}
                  label="Handle"
                  value={coreForm.handle}
                  onChange={(value) => updateCore("handle", value)}
                  error={coreErrors.handle}
                  placeholder="jane.shoots"
                />
                <div>
                  <label
                    htmlFor={uid + "-edit-platform"}
                    className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
                  >
                    Platform
                  </label>
                  <select
                    id={uid + "-edit-platform"}
                    value={coreForm.platform}
                    onChange={(event) => updateCore("platform", event.target.value as Platform)}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                  >
                    {platformOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
                <CoreField
                  id={uid + "-edit-followers"}
                  label="Followers"
                  value={coreForm.followers}
                  onChange={(value) => updateCore("followers", value)}
                  error={coreErrors.followers}
                  placeholder="25000"
                />
                <CoreField
                  id={uid + "-edit-rate"}
                  label="Rate card"
                  value={coreForm.rateCard}
                  onChange={(value) => updateCore("rateCard", value)}
                  error={coreErrors.rateCard}
                  placeholder="HK$1,200"
                />
                <CoreField
                  id={uid + "-edit-whatsapp"}
                  label="WhatsApp"
                  value={coreForm.whatsapp}
                  onChange={(value) => updateCore("whatsapp", value)}
                  placeholder="+852 9123 4567"
                />
                <CoreField
                  id={uid + "-edit-email"}
                  label="Email"
                  type="email"
                  value={coreForm.email}
                  onChange={(value) => updateCore("email", value)}
                  placeholder="jane@example.com"
                />
                <div>
                  <label
                    htmlFor={uid + "-edit-tier"}
                    className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
                  >
                    Tier
                  </label>
                  <select
                    id={uid + "-edit-tier"}
                    value={coreForm.tier}
                    onChange={(event) => updateCore("tier", event.target.value as KolTier)}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                  >
                    {tierOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <CoreField
                    id={uid + "-edit-niches"}
                    label="Niches"
                    value={coreForm.niches}
                    onChange={(value) => updateCore("niches", value)}
                    placeholder="Fashion, Lifestyle"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor={uid + "-edit-notes"}
                    className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
                  >
                    Notes
                  </label>
                  <textarea
                    id={uid + "-edit-notes"}
                    value={coreForm.notes}
                    onChange={(event) => updateCore("notes", event.target.value)}
                    rows={3}
                    placeholder="Working notes about this creator"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                  />
                </div>
              </div>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setCoreErrors({});
                  }}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800"
                >
                  <Save size={13} /> Save changes
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Stat label="Followers" value={formatFollowers(kol.followers)} />
                <Stat label="Engagement" value={`${displayKolEr(kol)}%`} />
                <Stat label="Rating" value={String(kol.rating)} />
                <Stat label="Rate card" value={formatRateCard(kol.rateCard)} />
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <Detail label="Niches" value={kol.niches.join(", ") || "—"} />
                <Detail label="Region" value={kol.region || "—"} />
                <Detail label="Source" value={sourceLabels[kol.source]} />
                <Detail label="Tier" value={kol.tier} />
                <Detail label="Tags" value={kol.tags.join(", ") || "—"} />
                <Detail label="Added" value={kol.dateAdded.slice(0, 10)} />
                <Detail
                  label="Last contacted"
                  value={kol.lastContactedAt ? kol.lastContactedAt.slice(0, 10) : "—"}
                />
                <Detail
                  label="WhatsApp"
                  value={
                    kol.whatsapp ? (
                      <a
                        href={`https://wa.me/${kol.whatsapp.replace(/[^\d]/g, "")}`}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center gap-1 text-slate-700 hover:underline"
                      >
                        <MessageCircle size={12} /> {kol.whatsapp}
                      </a>
                    ) : (
                      "—"
                    )
                  }
                />
                <Detail
                  label="Email"
                  value={
                    kol.email ? (
                      <a
                        href={`mailto:${kol.email}`}
                        className="inline-flex items-center gap-1 text-slate-700 hover:underline"
                      >
                        <Mail size={12} /> {kol.email}
                      </a>
                    ) : (
                      "—"
                    )
                  }
                />
              </dl>
            </>
          )}

          <div className="border border-slate-200 rounded-lg p-4">
            <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-3">
              CRM ops
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor={uid + "-ops-lists"}
                  className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
                >
                  Lists
                </label>
                <input
                  id={uid + "-ops-lists"}
                  value={ops.lists}
                  onChange={(e) => setOps((prev) => ({ ...prev, lists: e.target.value }))}
                  placeholder="Retainer, Paid KOL"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor={uid + "-ops-profile"}
                  className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
                >
                  Profile URL
                </label>
                <input
                  id={uid + "-ops-profile"}
                  value={ops.profileUrl}
                  onChange={(e) => setOps((prev) => ({ ...prev, profileUrl: e.target.value }))}
                  placeholder="https://instagram.com/handle"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor={uid + "-ops-address"}
                  className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
                >
                  Shipping address
                </label>
                <input
                  id={uid + "-ops-address"}
                  value={ops.shippingAddress}
                  onChange={(e) =>
                    setOps((prev) => ({ ...prev, shippingAddress: e.target.value }))
                  }
                  placeholder="Flat / building, street, district"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500">
                Reliability:{" "}
                <span className="font-semibold text-slate-700">
                  {kol.reliability?.onTimeCount ?? 0} on-time
                </span>
                {" · "}
                <span className="font-semibold text-slate-700">
                  {kol.reliability?.lateCount ?? 0} late
                </span>
              </span>
              <button
                type="button"
                onClick={() => bump("onTimeCount")}
                className="px-2.5 py-1.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-medium hover:bg-emerald-100"
              >
                +1 On-time
              </button>
              <button
                type="button"
                onClick={() => bump("lateCount")}
                className="px-2.5 py-1.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 text-xs font-medium hover:bg-amber-100"
              >
                +1 Late
              </button>
              <label
                htmlFor={uid + "-ops-rev"}
                className="ml-auto flex items-center gap-1.5 text-xs text-slate-500"
              >
                Avg revisions
                <input
                  id={uid + "-ops-rev"}
                  type="number"
                  min={0}
                  step={0.5}
                  value={ops.avgRevisions}
                  onChange={(e) =>
                    setOps((prev) => ({ ...prev, avgRevisions: e.target.value }))
                  }
                  className="w-16 px-2 py-1 bg-white border border-slate-200 rounded-md text-sm text-slate-700 focus:border-slate-400 outline-none"
                />
              </label>
            </div>

            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={saveOps}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800"
              >
                <Save size={13} /> {savedOps ? "Saved" : "Save CRM ops"}
              </button>
            </div>
          </div>

          {kol.notes ? (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-slate-700">
              <span className="text-[10px] font-semibold text-amber-700 uppercase tracking-wider block mb-1">
                Notes
              </span>
              {kol.notes}
            </div>
          ) : null}

          <div>
            <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-2 flex items-center gap-1.5">
              <History size={12} /> Post history ({kol.posts.length})
            </p>
            {kol.posts.length === 0 ? (
              <p className="text-sm text-slate-500">
                No posts recorded yet — capture one from the application detail panel.
              </p>
            ) : (
              <ul className="space-y-3">
                {kol.posts.map((post) => {
                  const campaign = getCampaignById(post.campaignId);
                  return (
                    <li key={post.id} className="border border-slate-100 rounded-lg p-4">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-semibold text-slate-800 text-sm">
                          {campaign?.name ?? `Campaign #${post.campaignId}`}
                        </span>
                        <PlatformBadge platform={post.platform} />
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        Posted {post.postDate}
                        {post.postType ? ` · ${post.postType}` : ""}
                        {post.variantId
                          ? ` · ${campaign?.variants.find((v) => v.id === post.variantId)?.label ?? post.variantId}`
                          : ""}
                      </p>
                      <a
                        href={post.postUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="mt-2 inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 break-all"
                      >
                        {post.postUrl} <ExternalLink size={10} className="flex-shrink-0" />
                      </a>
                      {post.metrics ? (
                        <div className="mt-3 grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                          <Metric label="Reach" value={post.metrics.reach} />
                          <Metric label="Views" value={post.metrics.views} />
                          <Metric label="Likes" value={post.metrics.likes} />
                          <Metric label="Comments" value={post.metrics.comments} />
                          <Metric label="Saves" value={post.metrics.saves} />
                          <Metric label="ER" value={post.metrics.er ? `${post.metrics.er}%` : undefined} />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const CoreField = ({
  id,
  label,
  value,
  onChange,
  error,
  placeholder,
  type = "text",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
  type?: string;
}) => (
  <div>
    <label
      htmlFor={id}
      className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1"
    >
      {label}
    </label>
    <input
      id={id}
      type={type}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-invalid={error ? "true" : undefined}
      className={
        "w-full px-3 py-2 bg-white border rounded-lg text-sm outline-none " +
        (error ? "border-rose-300 focus:border-rose-400" : "border-slate-200 focus:border-slate-400")
      }
    />
    {error ? <p className="mt-1 text-xs text-rose-600">{error}</p> : null}
  </div>
);

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="bg-slate-50 border border-slate-100 rounded-lg p-3 text-center">
    <p className="text-[10px] uppercase tracking-wider text-slate-400">{label}</p>
    <p className="font-semibold text-slate-800 mt-0.5">{value}</p>
  </div>
);

const Detail = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div>
    <dt className="text-[10px] uppercase tracking-wider text-slate-400">{label}</dt>
    <dd className="text-slate-700 mt-0.5 break-words">{value}</dd>
  </div>
);

const Metric = ({ label, value }: { label: string; value?: number | string }) => (
  <div className="bg-slate-50 rounded-lg py-1.5">
    <p className="text-[9px] uppercase tracking-wider text-slate-400">{label}</p>
    <p className="text-xs font-semibold text-slate-700">
      {value === undefined ? "—" : typeof value === "number" ? value.toLocaleString("en-US") : value}
    </p>
  </div>
);

export default KolProfileDialog;
