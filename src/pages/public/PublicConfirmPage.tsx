import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Package, Store, Truck } from "lucide-react";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useKol } from "@/context/KolContext";
import { findStores } from "@/data/stores";
import type { FulfillmentMethod } from "@/types";

/**
 * The page a KOL opens from their campaign magic link.
 *
 * One job: confirm the collaboration and say how the product should reach
 * them, once. Everything shown here is public-safe campaign data — the
 * internal budget, fee numbers and notes never reach this page.
 *
 * Deliberately does not import any dashboard-only context: it runs under
 * PublicLayout, outside the dashboard gate.
 */
const PublicConfirmPage = () => {
  const { token } = useParams<{ token: string }>();
  const { applications, getByConfirmToken, submitMagicConfirmation } = useApplications();
  const { getById: getCampaignById } = useCampaigns();
  const { getById: getKolById } = useKol();

  const application = token ? getByConfirmToken(token) : undefined;
  const campaign = application ? getCampaignById(application.campaignId) : undefined;
  const kol = application ? getKolById(application.kolId) : undefined;

  const stores = useMemo(
    () => (campaign ? findStores(campaign.storeIds) : []),
    [campaign],
  );

  const [method, setMethod] = useState<FulfillmentMethod>(
    application?.fulfillmentMethod ?? "courier",
  );
  const [variantId, setVariantId] = useState<string>(application?.variantId ?? "");
  const [recipient, setRecipient] = useState(application?.shippingRecipient ?? kol?.name ?? "");
  const [phone, setPhone] = useState(application?.shippingPhone ?? kol?.whatsapp ?? "");
  const [address, setAddress] = useState(application?.shippingAddress ?? kol?.shippingAddress ?? "");
  const [storeId, setStoreId] = useState(application?.pickupStoreId ?? campaign?.storeIds[0] ?? "");
  const [preferredDate, setPreferredDate] = useState(application?.pickupPreferredDate ?? "");
  const [terms, setTerms] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /*
   * A cold load renders this page before the record exists, so the initial
   * state above is empty. Once the record arrives, fill the form from it —
   * once per application, so a later state change can never overwrite what the
   * KOL has typed. The campaign and the KOL load independently of the
   * application, so the key includes them: it refills once when a companion
   * that was still missing arrives, and never after that.
   */
  const hydratedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!application) return;
    const key =
      application.id + "|" + (campaign?.id ?? "-") + "|" + (kol?.id ?? "-");
    if (hydratedKey.current === key) return;
    hydratedKey.current = key;
    setMethod(application.fulfillmentMethod ?? "courier");
    setVariantId(application.variantId ?? "");
    setRecipient(application.shippingRecipient ?? kol?.name ?? "");
    setPhone(application.shippingPhone ?? kol?.whatsapp ?? "");
    setAddress(application.shippingAddress ?? kol?.shippingAddress ?? "");
    setStoreId(application.pickupStoreId ?? campaign?.storeIds[0] ?? "");
    setPreferredDate(application.pickupPreferredDate ?? "");
  }, [application, campaign, kol]);

  /*
   * The receipt comes from the stored confirmation, not from a local flag:
   * submitMagicConfirmation writes confirmedAt, so the live record alone
   * decides what this page shows.
   */
  const showReceipt = Boolean(application?.confirmedAt) && !editing;

  /*
   * A cold load has no applications yet. Saying "invalid link" before the
   * data arrives would tell a real participant their link is dead.
   */
  if (!application) {
    const loading = applications.length === 0;
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 max-w-md w-full text-center">
          {loading ? (
            <p className="text-sm text-slate-500">Loading your confirmation…</p>
          ) : (
            <>
              <div className="mx-auto w-12 h-12 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
                <AlertTriangle size={22} />
              </div>
              <h1 className="mt-3 text-lg font-bold text-slate-800">Link not found or expired</h1>
              <p className="mt-1.5 text-sm text-slate-500 break-words">
                Please contact your campaign coordinator and we will send a fresh link.
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  const submit = () => {
    if (!terms) {
      setError("Please accept the collaboration terms to continue.");
      return;
    }
    const result = submitMagicConfirmation(application.confirmToken ?? "", {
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
    setError(null);
    setEditing(false);
  };

  const chosenStore = stores.find((store) => store.id === storeId);

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-xl mx-auto p-4 sm:p-6 space-y-4">
        <header className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
          <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
            Collaboration confirmation
          </p>
          <h1 className="mt-1 text-xl font-bold text-slate-900 break-words">
            Hi {kol?.name ?? "there"}
          </h1>
          <p className="mt-1 text-sm text-slate-600 break-words">
            {campaign?.name ?? "Your campaign"} · {campaign?.productName ?? ""}
          </p>
          {campaign?.postStartDate ? (
            <p className="mt-2 text-xs text-slate-500">
              Posting window: {campaign.postStartDate} → {campaign.postEndDate}
            </p>
          ) : null}
          {campaign?.feeDisplayEnabled && campaign.feeDisplayText ? (
            <p className="mt-2 text-xs text-slate-600 break-words">
              {campaign.feeDisplayText}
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
              {application.fulfillmentMethod === "courier" ? (
                <>
                  <p className="font-medium">Courier delivery</p>
                  <p className="break-words">{application.shippingRecipient}</p>
                  <p className="break-words">{application.shippingPhone}</p>
                  <p className="break-words">{application.shippingAddress}</p>
                </>
              ) : (
                <>
                  <p className="font-medium">Store pickup</p>
                  <p className="break-words">
                    {findStores(campaign?.storeIds ?? []).find(
                      (store) => store.id === application.pickupStoreId,
                    )?.name ?? application.pickupStoreId}
                  </p>
                  {application.pickupPreferredDate ? (
                    <p>Preferred date: {application.pickupPreferredDate}</p>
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
            {campaign && campaign.deliverables.length > 0 ? (
              <section className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
                <h2 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
                  <Package size={15} /> What we are asking for
                </h2>
                <ul className="mt-2 space-y-1 text-sm text-slate-600">
                  {campaign.deliverables.map((item, index) => (
                    <li key={String(index)} className="break-words">
                      {item.count}× {item.type} on {item.platform}
                      {item.length ? " (" + item.length + ")" : ""}
                    </li>
                  ))}
                </ul>
                {campaign.disclosureText ? (
                  <p className="mt-2 text-xs text-slate-500 break-words">
                    Disclosure: {campaign.disclosureText}
                  </p>
                ) : null}
              </section>
            ) : null}

            {campaign && campaign.variants.length > 0 ? (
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
                  {campaign.variants.map((variant) => (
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
              onClick={submit}
              disabled={!terms}
              className="w-full px-4 py-3 bg-slate-900 text-white rounded-xl text-sm font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              Confirm my details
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
          Sent by your campaign coordinator. Reply to their message if anything looks wrong.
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
