import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Sparkles,
  UserPlus,
  X,
} from "lucide-react";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useKol } from "@/context/KolContext";
import { parseFollowerCount } from "@/data/seedKols";
import { enrichKolProfile, type EnrichKolResult } from "@/services/kolEnrichApi";
import { formatRateCard } from "@/utils/format";
import { hasNegativeNumber, validateRateCardInput } from "@/utils/inputValidation";
import { parseKolSourceInput } from "@/utils/kolUrl";
import type { Kol, KolTier, OutreachTier, Platform } from "@/types";

interface AddKolDialogProps {
  onClose: () => void;
  /** Opens the record that quick-add matched, instead of creating a second one. */
  onOpenExisting?: (kol: Kol) => void;
  /**
   * A link or @handle the marketer already pasted into the quick-add bar.
   * The dialog opens with platform, handle and profile link filled in, so the
   * paste is never retyped.
   */
  initialSource?: string;
  /** Starts the profile fetch on open when launched from the quick-add bar. */
  autoFetch?: boolean;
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

/** The lists a retainer agency actually sorts creators into. */
const LIST_PRESETS = ["Retainer", "Paid KOL", "Seeding KOC"];

/** Human labels for the fetch sources the Edge Function reports. */
const SOURCE_LABELS: Record<EnrichKolResult["source"], string> = {
  youtube_api: "YouTube Data API",
  apify: "Apify Instagram Scraper",
  opengraph: "public profile metadata",
  fallback: "public profile preview",
  local: "local mode",
};

type FetchStatus = { tone: "success" | "warn" | "error"; text: string };

const STATUS_STYLES: Record<FetchStatus["tone"], string> = {
  success: "bg-emerald-50 border-emerald-200 text-emerald-800",
  warn: "bg-amber-50 border-amber-200 text-amber-800",
  error: "bg-rose-50 border-rose-200 text-rose-700",
};

/**
 * Quick-add a creator from whatever was copied out of the social app.
 *
 * Paste a profile link and the platform, handle and profile URL fill in. If
 * the handle already exists the dialog says so before anything is written —
 * the cockpit must never leave two CRM rows for one person.
 */
const AddKolDialog = ({ onClose, onOpenExisting, initialSource, autoFetch }: AddKolDialogProps) => {
  const { addKol, findByHandle } = useKol();
  const { campaigns } = useCampaigns();
  const { inviteKolToCampaign } = useApplications();
  const uid = useId();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    followers?: string;
    rateCard?: string;
  }>({});
  const seeded = useMemo(
    () => (initialSource?.trim() ? parseKolSourceInput(initialSource) : null),
    [initialSource],
  );
  const [source, setSource] = useState(initialSource ?? "");
  const [customList, setCustomList] = useState("");
  const [form, setForm] = useState({
    name: "",
    handle: seeded?.handle ?? "",
    platform: (seeded?.platform ?? "Instagram") as Platform,
    profileUrl: seeded?.profileUrl ?? "",
    followers: "",
    whatsapp: "",
    email: "",
    niches: "",
    region: "HK",
    tier: "Micro" as KolTier,
    rateCard: "HK$0",
    notes: "",
    lists: [] as string[],
    shippingAddress: "",
    campaignId: "",
    outreachTier: "paid" as OutreachTier,
  });
  const [fetching, setFetching] = useState(false);
  const [fetchStatus, setFetchStatus] = useState<FetchStatus | null>(null);
  const [avatarUrl, setAvatarUrl] = useState("");
  const [fetchedAt, setFetchedAt] = useState("");
  // StrictMode double-invokes mount effects; this keeps auto-fetch to one call.
  const autoFetched = useRef(false);
  const fetchInFlight = useRef(false);

  const update = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (key === "followers" || key === "rateCard") {
      const fieldKey = key as "followers" | "rateCard";
      setFieldErrors((prev) =>
        prev[fieldKey] ? { ...prev, [fieldKey]: undefined } : prev,
      );
    }
  };

  // Escape closes the dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  /** Paste handling: one field feeds platform, handle and profile URL. */
  const handleSourceChange = (value: string) => {
    setSource(value);
    setFetchStatus(null);
    const parsed = parseKolSourceInput(value);
    const currentHandle = form.handle.trim().toLowerCase().replace(/^@/, "");
    if (parsed.handle && currentHandle && parsed.handle !== currentHandle) {
      // A different profile was pasted — drop the previous profile's avatar and sync mark.
      setAvatarUrl("");
      setFetchedAt("");
    }
    setForm((prev) => ({
      ...prev,
      platform: parsed.platform ?? prev.platform,
      handle: parsed.handle || prev.handle,
      profileUrl: parsed.profileUrl ?? prev.profileUrl,
    }));
  };

  const existing = form.handle.trim() ? findByHandle(form.handle) : undefined;

  /**
   * Fetches public profile metadata through the enrich-kol-profile Edge
   * Function and pre-fills only the fields the marketer has not touched yet.
   * A handle already in the CRM is cache-first: no remote call is spent.
   */
  const runFetch = useCallback(async () => {
    const raw = source.trim() || form.handle.trim();
    if (!raw || fetchInFlight.current) return;

    const parsed = parseKolSourceInput(raw);
    const requestHandle = parsed.handle || form.handle.trim();
    if (!requestHandle) return;
    if (findByHandle(requestHandle)) {
      // The amber "Already in CRM" banner already points at the existing record.
      setFetchStatus(null);
      return;
    }

    fetchInFlight.current = true;
    setFetching(true);
    setFetchStatus(null);
    try {
      const result = await enrichKolProfile({
        url: parsed.profileUrl,
        handle: requestHandle,
        platform: parsed.platform ?? form.platform,
      });

      if (!result.ok) {
        setFetchStatus({
          tone: "error",
          text: result.error ?? "Profile fetch failed — fill the details manually or try again.",
        });
        return;
      }

      const profile = result.profile;
      if (profile) {
        setForm((prev) => {
          const next = { ...prev };
          if (!next.name.trim() && profile.name) next.name = profile.name;
          if (
            !next.followers.trim() &&
            typeof profile.followers === "number" &&
            profile.followers > 0
          ) {
            next.followers = String(profile.followers);
          }
          // Tier starts on the default "Micro"; only replace it while untouched.
          if (next.tier === "Micro" && profile.tier) next.tier = profile.tier;
          if (!next.email.trim() && profile.email) next.email = profile.email;
          if (!next.whatsapp.trim() && profile.whatsapp) next.whatsapp = profile.whatsapp;
          if (!next.niches.trim() && profile.niches && profile.niches.length > 0) {
            next.niches = profile.niches.join(", ");
          }
          if (!next.notes.trim() && profile.bio) next.notes = profile.bio;
          if (!next.handle.trim() && profile.handle) next.handle = profile.handle;
          if (!next.profileUrl.trim() && profile.profileUrl) next.profileUrl = profile.profileUrl;
          return next;
        });
        const avatar = profile.avatar;
        if (avatar) setAvatarUrl((current) => current || avatar);
      }

      if (result.partial) {
        setFetchStatus({
          tone: "warn",
          text: result.hint ?? "Partial details fetched — review and complete any missing fields.",
        });
      } else {
        setFetchStatus({
          tone: "success",
          text: "Auto-filled from " + SOURCE_LABELS[result.source] + ".",
        });
      }

      const hasProfileData = Boolean(
        profile &&
          (profile.name ||
            profile.followers ||
            profile.bio ||
            profile.email ||
            profile.whatsapp ||
            profile.avatar),
      );
      if (
        result.source !== "local" &&
        result.source !== "fallback" &&
        (hasProfileData || !result.partial)
      ) {
        setFetchedAt(new Date().toISOString());
      }
    } catch {
      setFetchStatus({
        tone: "error",
        text: "Could not fetch the profile right now — fill the details manually or try again.",
      });
    } finally {
      fetchInFlight.current = false;
      setFetching(false);
    }
  }, [source, form.handle, form.platform, findByHandle]);

  // Launched from the top quick-add bar: start fetching once on mount.
  useEffect(() => {
    if (!autoFetch || autoFetched.current) return;
    if (!initialSource?.trim()) return;
    const parsed = parseKolSourceInput(initialSource);
    if (parsed.handle && findByHandle(parsed.handle)) return;
    autoFetched.current = true;
    void runFetch();
  }, [autoFetch, initialSource, findByHandle, runFetch]);

  const campaignOptions = useMemo(
    () =>
      campaigns.filter(
        (campaign) =>
          campaign.status === "Draft" ||
          campaign.status === "Planning" ||
          campaign.status === "Active",
      ),
    [campaigns],
  );

  const toggleList = (value: string) => {
    setForm((prev) => ({
      ...prev,
      lists: prev.lists.includes(value)
        ? prev.lists.filter((entry) => entry !== value)
        : [...prev.lists, value],
    }));
  };

  const addCustomList = () => {
    const value = customList.trim();
    if (!value) return;
    setForm((prev) => ({
      ...prev,
      lists: prev.lists.includes(value) ? prev.lists : [...prev.lists, value],
    }));
    setCustomList("");
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    if (!form.name.trim() || !form.handle.trim()) {
      setError("Name and social handle are required.");
      return;
    }
    if (existing) {
      setError("This handle is already in the CRM. Open the existing profile instead.");
      return;
    }
    const nextFieldErrors: { followers?: string; rateCard?: string } = {};
    if (hasNegativeNumber(form.followers)) {
      nextFieldErrors.followers = "Followers cannot be negative.";
    }
    const rateCardError = validateRateCardInput(form.rateCard);
    if (rateCardError) nextFieldErrors.rateCard = rateCardError;
    if (nextFieldErrors.followers || nextFieldErrors.rateCard) {
      setFieldErrors(nextFieldErrors);
      return;
    }
    setFieldErrors({});

    const created = addKol({
      name: form.name.trim(),
      handle: form.handle.trim(),
      platform: form.platform,
      platforms: [form.platform],
      primaryPlatform: form.platform,
      followers: parseFollowerCount(form.followers),
      whatsapp: form.whatsapp.trim(),
      email: form.email.trim(),
      niches: form.niches
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean),
      region: form.region.trim(),
      tier: form.tier,
      rateCard: formatRateCard(form.rateCard),
      status: "active",
      notes: form.notes.trim() || undefined,
      profileUrl: form.profileUrl.trim() || undefined,
      shippingAddress: form.shippingAddress.trim() || undefined,
      lists: form.lists.length > 0 ? form.lists : undefined,
      avatar: avatarUrl || undefined,
      lastSyncedAt: fetchedAt || undefined,
    });

    if (form.campaignId) {
      inviteKolToCampaign({
        campaignId: Number(form.campaignId),
        kolId: created.id,
        outreachTier: form.outreachTier,
        // The KOL context has not re-rendered yet, so pass the record we just
        // made — without it the invitation goes out with no promo code.
        kol: created,
      });
    }

    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={uid + "-title"}
        className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between flex-shrink-0">
          <h3 id={uid + "-title"} className="text-lg font-bold text-slate-800 flex items-center gap-2">
            <UserPlus size={18} /> Add KOL
          </h3>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-auto scrollbar-thin p-6 space-y-5">
            <div>
              <Label htmlFor={uid + "-source"} hint="Fills platform, handle and link">
                Paste profile URL or @handle
              </Label>
              <div className="flex items-center gap-2">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt="Profile avatar preview"
                    className="w-10 h-10 rounded-full object-cover border border-slate-200 flex-shrink-0"
                  />
                ) : null}
                <input
                  id={uid + "-source"}
                  value={source}
                  onChange={(e) => handleSourceChange(e.target.value)}
                  placeholder="https://www.instagram.com/nataliepang720/ or @nataliepang720"
                  className="flex-1 min-w-0 px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
                />
                <button
                  type="button"
                  onClick={() => void runFetch()}
                  disabled={fetching || (!source.trim() && !form.handle.trim())}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 disabled:opacity-50 flex-shrink-0"
                >
                  {fetching ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  {fetching ? "Fetching…" : "Fetch"}
                </button>
              </div>
              {fetchStatus ? (
                <div
                  role={fetchStatus.tone === "error" ? "alert" : "status"}
                  className={
                    "mt-2 flex items-start gap-2 border rounded-lg px-3 py-2 text-xs font-medium " +
                    STATUS_STYLES[fetchStatus.tone]
                  }
                >
                  {fetchStatus.tone === "success" ? (
                    <CheckCircle2 size={14} className="mt-0.5 flex-shrink-0" />
                  ) : (
                    <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
                  )}
                  <span className="min-w-0 flex-1">{fetchStatus.text}</span>
                </div>
              ) : null}
            </div>

            {existing ? (
              <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
                <AlertTriangle size={15} className="text-amber-600 mt-0.5 flex-shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-amber-800">
                    Already in CRM: {existing.name} ({existing.handle})
                  </p>
                  {onOpenExisting ? (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenExisting(existing);
                        onClose();
                      }}
                      className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:underline"
                    >
                      Open existing profile <ExternalLink size={11} />
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field id={uid + "-name"} label="Name" required value={form.name} onChange={(v) => update("name", v)} placeholder="Jane Wong" />
              <Field id={uid + "-handle"} label="Handle" required value={form.handle} onChange={(v) => update("handle", v)} placeholder="jane.shoots" />
              <div>
                <Label htmlFor={uid + "-platform"}>Platform</Label>
                <select
                  id={uid + "-platform"}
                  value={form.platform}
                  onChange={(e) => update("platform", e.target.value as Platform)}
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
                >
                  {platformOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>
              <Field id={uid + "-followers"} label="Followers" value={form.followers} onChange={(v) => update("followers", v)} placeholder="25K" error={fieldErrors.followers} />
              <Field id={uid + "-whatsapp"} label="WhatsApp" value={form.whatsapp} onChange={(v) => update("whatsapp", v)} placeholder="+852 9123 4567" />
              <Field id={uid + "-email"} label="Email" type="email" value={form.email} onChange={(v) => update("email", v)} placeholder="jane@example.com" />
              <Field id={uid + "-rate"} label="Rate card" value={form.rateCard} onChange={(v) => update("rateCard", v)} placeholder="HK$1,200" error={fieldErrors.rateCard} />
              <div>
                <Label htmlFor={uid + "-tier"}>Tier</Label>
                <select
                  id={uid + "-tier"}
                  value={form.tier}
                  onChange={(e) => update("tier", e.target.value as KolTier)}
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
                >
                  {tierOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <Field id={uid + "-address"} label="Shipping address" hint="Reused to prefill the KOL magic link" value={form.shippingAddress} onChange={(v) => update("shippingAddress", v)} placeholder="Flat / building, street, district" />
              </div>
            </div>

            <div>
              <Label htmlFor={uid + "-lists"}>Lists</Label>
              <div className="flex flex-wrap gap-2">
                {LIST_PRESETS.map((preset) => {
                  const active = form.lists.includes(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => toggleList(preset)}
                      aria-pressed={active}
                      className={
                        "px-3 py-1.5 text-sm font-medium rounded-full border transition-colors " +
                        (active
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50")
                      }
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2 mt-2">
                <input
                  id={uid + "-lists"}
                  value={customList}
                  onChange={(e) => setCustomList(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addCustomList();
                    }
                  }}
                  placeholder="Add a custom list..."
                  className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
                />
                <button
                  type="button"
                  onClick={addCustomList}
                  className="px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
                >
                  Add
                </button>
              </div>
              {form.lists.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {form.lists.map((entry) => (
                    <span
                      key={entry}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full bg-slate-100 text-slate-600"
                    >
                      {entry}
                      <button
                        type="button"
                        aria-label={"Remove " + entry}
                        onClick={() => toggleList(entry)}
                        className="text-slate-400 hover:text-rose-600"
                      >
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
              <div>
                <Label htmlFor={uid + "-campaign"} hint="Optional">
                  Also invite to campaign
                </Label>
                <select
                  id={uid + "-campaign"}
                  value={form.campaignId}
                  onChange={(e) => update("campaignId", e.target.value)}
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                >
                  <option value="">None</option>
                  {campaignOptions.map((campaign) => (
                    <option key={campaign.id} value={String(campaign.id)}>
                      {campaign.name}
                    </option>
                  ))}
                </select>
              </div>
              {form.campaignId ? (
                <div>
                  <p className="text-xs font-semibold text-slate-600 mb-1.5">Outreach</p>
                  <div className="flex gap-2">
                    {(["paid", "seeding"] as OutreachTier[]).map((tier) => (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => update("outreachTier", tier)}
                        aria-pressed={form.outreachTier === tier}
                        className={
                          "flex-1 px-3 py-2 rounded-lg text-xs font-medium border transition-colors " +
                          (form.outreachTier === tier
                            ? "bg-white border-slate-900 text-slate-900 ring-1 ring-slate-900"
                            : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50")
                        }
                      >
                        {tier === "paid" ? "Paid KOL" : "Free KOC / Seeding"}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1.5">
                    An invitation is created on the campaign pipeline with a magic confirm link.
                  </p>
                </div>
              ) : null}
            </div>
          </div>

          {error ? (
            <p role="alert" className="mx-6 mb-4 text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {error}
            </p>
          ) : null}

          <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/60 flex justify-end gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={Boolean(existing)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              <UserPlus size={14} /> Add KOL
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const Label = ({
  children,
  htmlFor,
  required,
  hint,
}: {
  children: ReactNode;
  htmlFor: string;
  required?: boolean;
  hint?: string;
}) => (
  <label
    htmlFor={htmlFor}
    className="flex items-baseline justify-between text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
  >
    <span>
      {children}
      {required ? <span className="text-rose-500 ml-0.5">*</span> : null}
    </span>
    {hint ? <span className="text-[10px] font-normal text-slate-400 normal-case">{hint}</span> : null}
  </label>
);

const Field = ({
  id,
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  required,
  hint,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  required?: boolean;
  hint?: string;
  error?: string;
}) => (
  <div>
    <Label htmlFor={id} required={required} hint={hint}>
      {label}
    </Label>
    <input
      id={id}
      type={type}
      required={required}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-invalid={error ? "true" : undefined}
      className={
        "w-full px-3 py-2.5 bg-white border rounded-lg text-sm focus:ring-2 focus:ring-slate-100 outline-none " +
        (error
          ? "border-rose-300 focus:border-rose-400"
          : "border-slate-200 focus:border-slate-400")
      }
    />
    {error ? <p className="mt-1 text-xs text-rose-600">{error}</p> : null}
  </div>
);

export default AddKolDialog;
