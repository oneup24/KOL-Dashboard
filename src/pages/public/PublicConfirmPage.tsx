import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Loader2, Package, Store, Truck } from "lucide-react";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useKol } from "@/context/KolContext";
import { findStores } from "@/data/stores";
import { isSupabaseConfigured } from "@/lib/supabase";
import {
  fetchPublicConfirmation,
  submitPublicConfirmation,
  type PublicConfirmData,
  type PublicConfirmReason,
} from "@/services/publicApi";
import type { Application, Campaign, FulfillmentMethod, Kol } from "@/types";

/**
 * The page a KOL opens from their campaign magic link.
 *
 * One job: confirm the collaboration and say how the product should reach
 * them, once. Everything shown here is public-safe campaign data — the
 * internal budget, fee numbers and notes never reach this page.
 *
 * TWO SOURCES, ONE SCREEN
 * -----------------------
 * In multi-tenant mode the page reads and writes through the public
 * `public-confirm-read` / `public-confirm-submit` Edge Functions, because a
 * KOL on a phone has no session and must never touch a table directly. In
 * local/demo mode it keeps using the dashboard contexts, untouched, so the
 * static build still works end to end.
 *
 * Either way the page renders one shape. It deliberately imports no
 * dashboard-only context: it runs under PublicLayout, outside the
 * dashboard gate.
 */

/** The words the page uses for each refusal the server can report. */
const reasonCopy: Record<PublicConfirmReason, string> = {
  not_configured: "This link is not available in this build.",
  network_error: "We could not reach the server. Check your connection and try again.",
  not_found: "This confirmation link is not valid.",
  missing_token: "This confirmation link is not valid.",
  terms_required: "Please accept the collaboration terms to continue.",
  invalid_method: "Choose courier delivery or store pickup.",
  missing_fields: "Please fill in the recipient, contact number and delivery address.",
  missing_store: "Please choose a store to collect from.",
  invalid_json: "We could not read that submission. Please try again.",
  server_error: "Something went wrong on our side. Please try again.",
};

/**
 * The message for a refusal.
 *
 * Every reason is mapped, and there is always a fallback — a blank line
 * under the button is not an acceptable answer to a failed submit.
 */
const describeReason = (
  reason: PublicConfirmReason | undefined,
  message?: string,
): string => {
  const copy = reason ? reasonCopy[reason] : undefined;
  return copy ?? message ?? reasonCopy.server_error;
};

/** Builds the same view the server returns, out of the local contexts. */
const buildLocalView = (
  application: Application | undefined,
  campaign: Campaign | undefined,
  kol: Kol | undefined,
): PublicConfirmData | null => {
  if (!application) return null;
  return {
    application: {
      id: application.id,
      status: application.status,
      outreachTier: application.outreachTier,
      variantId: application.variantId,
      pickupStoreId: application.pickupStoreId,
      fulfillmentMethod: application.fulfillmentMethod,
      shippingRecipient: application.shippingRecipient,
      shippingPhone: application.shippingPhone,
      shippingAddress: application.shippingAddress,
      pickupPreferredDate: application.pickupPreferredDate,
      confirmedAt: application.confirmedAt,
      termsAcceptedAt: application.termsAcceptedAt,
    },
    kol: {
      name: kol?.name ?? "",
      handle: kol?.handle ?? "",
      whatsapp: kol?.whatsapp ?? "",
      shippingAddress: kol?.shippingAddress ?? "",
    },
    campaign: {
      id: campaign ? String(campaign.id) : "",
      slug: campaign?.slug ?? "",
      name: campaign?.name ?? "",
      productName: campaign?.productName ?? "",
      productUrl: campaign?.productUrl ?? "",
      productImage: campaign?.productImage ?? "",
      deliverables: campaign?.deliverables ?? [],
      variants: campaign?.variants ?? [],
      disclosureText: campaign?.disclosureText ?? "",
      feeDisplayEnabled: campaign?.feeDisplayEnabled ?? false,
      feeDisplayText: campaign?.feeDisplayText ?? "",
      postStartDate: campaign?.postStartDate ?? "",
      postEndDate: campaign?.postEndDate ?? "",
      storeIds: campaign?.storeIds ?? [],
    },
    // The demo build has no workspace behind it, so the store list is the
    // campaign's own branch ids resolved from the demo data.
    workspace: { brandName: "", stores: findStores(campaign?.storeIds ?? []) },
  };
};

interface RemoteState {
  status: "idle" | "loading" | "ready" | "missing" | "error";
  data: PublicConfirmData | null;
  message?: string;
}

const PublicConfirmPage = () => {
  const { token } = useParams<{ token: string }>();
  const remote = isSupabaseConfigured;
  const { applications, getByConfirmToken, submitMagicConfirmation } = useApplications();
  const { getById: getCampaignById } = useCampaigns();
  const { getById: getKolById } = useKol();

  const [remoteState, setRemoteState] = useState<RemoteState>({
    status: remote ? "loading" : "idle",
    data: null,
  });

  const localApplication = token && !remote ? getByConfirmToken(token) : undefined;
  const localCampaign = localApplication
    ? getCampaignById(localApplication.campaignId)
    : undefined;
  const localKol = localApplication ? getKolById(localApplication.kolId) : undefined;

  const localView = useMemo(
    () => (remote ? null : buildLocalView(localApplication, localCampaign, localKol)),
    [remote, localApplication, localCampaign, localKol],
  );

  /*
   * Multi-tenant mode reads the record from the public endpoint. The token is
   * the only input, so a cold load on a stranger phone works with no session
   * and no dashboard state.
   */
  useEffect(() => {
    if (!remote || !token) return;
    let cancelled = false;
    setRemoteState((prev) => ({ ...prev, status: "loading" }));
    void fetchPublicConfirmation(token).then((result) => {
      if (cancelled) return;
      if (result.ok && result.data) {
        setRemoteState({ status: "ready", data: result.data });
        return;
      }
      setRemoteState({
        status: result.reason === "not_found" ? "missing" : "error",
        data: null,
        message: describeReason(result.reason, result.message),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [remote, token]);

  const data = remote ? remoteState.data : localView;

  /*
   * The branches this campaign offers: the workspace's own list first,
   * filtered to the campaign, and the demo store list only when the workspace
   * has saved none.
   */
  const stores = useMemo(() => {
    if (!data) return [];
    const allowed = data.campaign.storeIds;
    const workspaceStores = data.workspace.stores;
    if (workspaceStores.length > 0) {
      const filtered =
        allowed.length > 0
          ? workspaceStores.filter((store) => allowed.includes(store.id))
          : workspaceStores;
      if (filtered.length > 0) return filtered;
    }
    return findStores(allowed);
  }, [data]);

  const [method, setMethod] = useState<FulfillmentMethod>(
    data?.application.fulfillmentMethod ?? "courier",
  );
  const [variantId, setVariantId] = useState<string>(data?.application.variantId ?? "");
  const [recipient, setRecipient] = useState(data?.application.shippingRecipient ?? "");
  const [phone, setPhone] = useState(data?.application.shippingPhone ?? "");
  const [address, setAddress] = useState(data?.application.shippingAddress ?? "");
  const [storeId, setStoreId] = useState(data?.application.pickupStoreId ?? "");
  const [preferredDate, setPreferredDate] = useState(
    data?.application.pickupPreferredDate ?? "",
  );
  const [terms, setTerms] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  /*
   * A cold load renders this page before the record exists, so the initial
   * state above is empty. Once the record arrives, fill the form from it —
   * once per application, so a later state change can never overwrite what the
   * KOL has typed. The creator and campaign may arrive after the application
   * in the local build, so the key includes them: it refills once when a
   * companion that was still missing arrives, and never after that.
   */
  const hydratedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!data) return;
    const key = [
      data.application.id,
      data.campaign.id,
      data.kol.name,
      data.kol.whatsapp,
    ].join("|");
    if (hydratedKey.current === key) return;
    hydratedKey.current = key;
    setMethod(data.application.fulfillmentMethod ?? "courier");
    setVariantId(data.application.variantId ?? "");
    setRecipient(data.application.shippingRecipient ?? data.kol.name ?? "");
    setPhone(data.application.shippingPhone ?? data.kol.whatsapp ?? "");
    setAddress(data.application.shippingAddress ?? data.kol.shippingAddress ?? "");
    setStoreId(data.application.pickupStoreId ?? data.campaign.storeIds[0] ?? "");
    setPreferredDate(data.application.pickupPreferredDate ?? "");
  }, [data]);

  /*
   * The receipt comes from the stored confirmation, not from a local flag:
   * both submit paths stamp confirmedAt, so the live record alone decides
   * what this page shows.
   */
  const showReceipt = Boolean(data?.application.confirmedAt) && !editing;

  /*
   * A cold load has no record yet. Saying "invalid link" before the data
   * arrives would tell a real participant their link is dead.
   */
  if (!data) {
    const loading = remote
      ? remoteState.status === "idle" || remoteState.status === "loading"
      : applications.length === 0;
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 max-w-md w-full text-center">
          {loading ? (
            <p className="inline-flex items-center gap-2 text-sm text-slate-500">
              <Loader2 size={14} className="animate-spin" /> Loading your confirmation…
            </p>
          ) : (
            <>
              <div className="mx-auto w-12 h-12 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
                <AlertTriangle size={22} />
              </div>
              <h1 className="mt-3 text-lg font-bold text-slate-800">Link not found or expired</h1>
              <p className="mt-1.5 text-sm text-slate-500 break-words">
                {remoteState.message ??
                  "Please contact your campaign coordinator and we will send a fresh link."}
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  const submit = async () => {
    if (!terms) {
      setError("Please accept the collaboration terms to continue.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (remote) {
        const result = await submitPublicConfirmation({
          token: token ?? "",
          fulfillmentMethod: method,
          variantId: variantId || undefined,
          shippingRecipient: recipient,
          shippingPhone: phone,
          shippingAddress: address,
          pickupStoreId: storeId,
          pickupPreferredDate: preferredDate || undefined,
          termsAccepted: true,
        });
        if (!result.ok || !result.application) {
          setError(describeReason(result.reason, result.message));
          return;
        }
        const saved = result.application;
        setRemoteState((prev) =>
          prev.data ? { status: "ready", data: { ...prev.data, application: saved } } : prev,
        );
      } else {
        const result = submitMagicConfirmation(localApplication?.confirmToken ?? "", {
          fulfillmentMethod: method,
          variantId: variantId || undefined,
          shippingRecipient: recipient,
          shippingPhone: phone,
          shippingAddress: address,
          pickupStoreId: storeId,
          pickupPreferredDate: preferredDate || undefined,
        });
        if (!result.ok) {
          setError(result.error ?? "Something went wrong. Please try again.");
          return;
        }
      }
      setEditing(false);
    } finally {
      setSubmitting(false);
    }
  };

  const chosenStore = stores.find((store) => store.id === storeId);
  const brandLine = data.workspace.brandName.trim();

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-xl mx-auto p-4 sm:p-6 space-y-4">
        <header className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
          <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
            {brandLine ? brandLine + " · " : ""}Collaboration confirmation
          </p>
          <h1 className="mt-1 text-xl font-bold text-slate-900 break-words">
            Hi {data.kol.name || "there"}
          </h1>
          <p className="mt-1 text-sm text-slate-600 break-words">
            {data.campaign.name || "Your campaign"} · {data.campaign.productName}
          </p>
          {data.campaign.postStartDate ? (
            <p className="mt-2 text-xs text-slate-500">
              Posting window: {data.campaign.postStartDate} → {data.campaign.postEndDate}
            </p>
          ) : null}
          {data.campaign.feeDisplayEnabled && data.campaign.feeDisplayText ? (
            <p className="mt-2 text-xs text-slate-600 break-words">
              {data.campaign.feeDisplayText}
            </p>
          ) : null}
        </header>

        {showReceipt ? (
          <div className="bg-white rounded-2xl border border-emerald-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center gap-2 text-emerald-700">
              <CheckCircle2 size={18} />
              <p className="font-semibold">You are confirmed — thank you!</p>
            </div>
            <div className="text-sm text-slate-700 space-y-1">
              {data.application.fulfillmentMethod === "courier" ? (
                <>
                  <p className="font-medium">Courier delivery</p>
                  <p className="break-words">{data.application.shippingRecipient}</p>
                  <p className="break-words">{data.application.shippingPhone}</p>
                  <p className="break-words">{data.application.shippingAddress}</p>
                </>
              ) : (
                <>
                  <p className="font-medium">Store pickup</p>
                  <p className="break-words">
                    {stores.find((store) => store.id === data.application.pickupStoreId)?.name ??
                      data.application.pickupStoreId}
                  </p>
                  {data.application.pickupPreferredDate ? (
                    <p>Preferred date: {data.application.pickupPreferredDate}</p>
                  ) : null}
                </>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Our team has been notified and will prepare your product and shooting brief.
            </p>
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="w-full px-4 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              Edit delivery details
            </button>
          </div>
        ) : (
          <>
            {data.campaign.deliverables.length > 0 ? (
              <section className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
                <h2 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
                  <Package size={15} /> What we are asking for
                </h2>
                <ul className="mt-2 space-y-1 text-sm text-slate-600">
                  {data.campaign.deliverables.map((item, index) => (
                    <li key={String(index)} className="break-words">
                      {item.count}× {item.type} on {item.platform}
                      {item.length ? " (" + item.length + ")" : ""}
                    </li>
                  ))}
                </ul>
                {data.campaign.disclosureText ? (
                  <p className="mt-2 text-xs text-slate-500 break-words">
                    Disclosure: {data.campaign.disclosureText}
                  </p>
                ) : null}
              </section>
            ) : null}

            {data.campaign.variants.length > 0 ? (
              <section className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
                <label
                  htmlFor="confirm-variant"
                  className="block text-sm font-semibold text-slate-800 mb-1.5"
                >
                  Which variant would you like?
                </label>
                <select
                  id="confirm-variant"
                  value={variantId}
                  onChange={(e) => setVariantId(e.target.value)}
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                >
                  <option value="">No preference</option>
                  {data.campaign.variants.map((variant) => (
                    <option key={variant.id} value={variant.id}>
                      {variant.label}
                    </option>
                  ))}
                </select>
              </section>
            ) : null}

            <section className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-800">How should we get the product to you?</h2>

              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => setMethod("courier")}
                  aria-pressed={method === "courier"}
                  className={
                    "flex items-center gap-3 p-3 rounded-xl border text-left " +
                    (method === "courier"
                      ? "border-slate-900 ring-1 ring-slate-900 bg-slate-50"
                      : "border-slate-200 bg-white hover:bg-slate-50")
                  }
                >
                  <Truck size={18} className="text-slate-700 flex-shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">Courier delivery</span>
                    <span className="block text-xs text-slate-500">速遞寄貨 — we ship to your address</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setMethod("store_pickup")}
                  aria-pressed={method === "store_pickup"}
                  className={
                    "flex items-center gap-3 p-3 rounded-xl border text-left " +
                    (method === "store_pickup"
                      ? "border-slate-900 ring-1 ring-slate-900 bg-slate-50"
                      : "border-slate-200 bg-white hover:bg-slate-50")
                  }
                >
                  <Store size={18} className="text-slate-700 flex-shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">Store pickup</span>
                    <span className="block text-xs text-slate-500">門市自取 — collect from a branch</span>
                  </span>
                </button>
              </div>

              {method === "courier" ? (
                <div className="space-y-3">
                  <Field label="Recipient name" value={recipient} onChange={setRecipient} id="confirm-recipient" />
                  <Field label="Contact number" value={phone} onChange={setPhone} id="confirm-phone" />
                  <Field label="Delivery address" value={address} onChange={setAddress} id="confirm-address" />
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="confirm-store" className="block text-xs font-semibold text-slate-600 mb-1">
                      Branch
                    </label>
                    <select
                      id="confirm-store"
                      value={storeId}
                      onChange={(e) => setStoreId(e.target.value)}
                      className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none"
                    >
                      {stores.map((store) => (
                        <option key={store.id} value={store.id}>
                          {store.name}
                        </option>
                      ))}
                    </select>
                    {chosenStore ? (
                      <div className="mt-1.5 text-xs text-slate-500 space-y-0.5">
                        <p className="break-words">{chosenStore.address}</p>
                        <p>{chosenStore.hours} · {chosenStore.phone}</p>
                      </div>
                    ) : null}
                  </div>
                  <Field
                    label="Preferred pickup date (optional)"
                    value={preferredDate}
                    onChange={setPreferredDate}
                    id="confirm-date"
                    type="date"
                  />
                </div>
              )}
            </section>

            <section className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={terms}
                  onChange={(e) => setTerms(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-400 flex-shrink-0"
                />
                <span className="text-xs text-slate-600 leading-relaxed">
                  I confirm I will produce the agreed deliverables inside the posting window,
                  label the content as an advertisement as required by the Trade Descriptions
                  Ordinance, and that the information I provided is accurate. I understand the
                  product is provided for this collaboration only and must not be resold.
                </span>
              </label>
            </section>

            {error ? (
              <p role="alert" className="text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {error}
              </p>
            ) : null}

            <button
              type="button"
              onClick={() => void submit()}
              disabled={!terms || submitting}
              className="w-full px-4 py-3 bg-slate-900 text-white rounded-xl text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : null}
              {submitting ? "Saving…" : "Confirm my details"}
            </button>

            {editing ? (
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="w-full px-4 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
              >
                Cancel
              </button>
            ) : null}
          </>
        )}

        <p className="text-center text-[11px] text-slate-400 pb-4">
          {brandLine ? brandLine + " · " : ""}Sent by your campaign coordinator. Reply to their
          message if anything looks wrong.
        </p>
      </div>
    </div>
  );
};

const Field = ({
  id,
  label,
  value,
  onChange,
  type = "text",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
}) => (
  <div>
    <label htmlFor={id} className="block text-xs font-semibold text-slate-600 mb-1">
      {label}
    </label>
    <input
      id={id}
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
    />
  </div>
);

export default PublicConfirmPage;
