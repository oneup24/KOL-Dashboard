import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowRight,
  ExternalLink,
  FileText,
  Plus,
  Target,
  Users,
  X,
} from "lucide-react";
import EmptyState from "@/components/shared/EmptyState";
import PageHeader from "@/components/shared/PageHeader";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import {
  useSalesCampaigns,
  type NewSalesCampaignInput,
} from "@/context/SalesCampaignsContext";
import { formatDay } from "@/utils/format";
import type { SalesCampaign, SalesCampaignStage } from "@/types";

/** The pipeline a client walks — mirrors the stage order in the context. */
const STAGE_ORDER: SalesCampaignStage[] = [
  "Target",
  "Pitch Sent",
  "Interested",
  "Quoted",
];

/** Slate while it is early, Action Blue once it is real. */
const stageBadge: Record<SalesCampaignStage, string> = {
  Target: "bg-slate-100 text-slate-600",
  "Pitch Sent": "bg-slate-200 text-slate-700",
  Interested: "bg-[#0066cc]/10 text-[#0066cc]",
  Quoted: "bg-[#0066cc] text-white",
};

const campaignStatusBadge: Record<SalesCampaign["status"], string> = {
  Active: "bg-[#0066cc]/10 text-[#0066cc]",
  Planning: "bg-slate-100 text-slate-600",
  Completed: "bg-slate-200 text-slate-700",
};

const inputClass =
  "w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none";

/**
 * The sales campaigns screen.
 *
 * One list of pitches on the left, the working campaign on the right: the
 * pool of CRM clients being pitched, and how far each one has got. Nothing
 * here is about creators — this is winning a customer.
 */
const SalesCampaignsPage = () => {
  const {
    salesCampaigns,
    createSalesCampaign,
    addClientToPool,
    advanceClientStage,
  } = useSalesCampaigns();
  const { getByType } = useCrmEntities();

  const clients = useMemo(() => getByType("client"), [getByType]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [clientId, setClientId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const selected = useMemo<SalesCampaign | undefined>(() => {
    if (salesCampaigns.length === 0) return undefined;
    return salesCampaigns.find((campaign) => campaign.id === selectedId) ?? salesCampaigns[0];
  }, [salesCampaigns, selectedId]);

  /** The clients already working this pitch — they cannot be pulled in twice. */
  const pooledIds = useMemo(
    () => new Set((selected?.pool ?? []).map((entry) => entry.clientEntityId)),
    [selected],
  );

  const chosenClient = clients.find((client) => client.id === clientId);
  const chosenIsPooled = chosenClient ? pooledIds.has(chosenClient.id) : false;

  const handlePull = () => {
    if (!selected || !chosenClient || chosenIsPooled) return;
    addClientToPool(selected.id, chosenClient);
    setNotice(`${chosenClient.name} added to the pool as a target.`);
    setClientId("");
  };

  const handleAdvance = (clientEntityId: string) => {
    if (!selected) return;
    advanceClientStage(selected.id, clientEntityId);
  };

  const handleCreate = (input: NewSalesCampaignInput) => {
    const created = createSalesCampaign(input);
    setSelectedId(created.id);
    setNotice(`${created.name} created.`);
  };

  const newButton = (
    <button
      type="button"
      onClick={() => setDialogOpen(true)}
      className="inline-flex items-center gap-2 px-4 py-2 bg-[#0066cc] hover:bg-[#0052a3] text-white rounded-lg text-sm font-medium"
    >
      <Plus size={14} /> New Sales Campaign
    </button>
  );

  return (
    <div>
      <PageHeader
        title="Sales Campaigns"
        description="Pitch a product at your CRM clients. Each campaign holds the pool of clients it is being sold to, and how far each one has got."
        actions={newButton}
      />

      {salesCampaigns.length === 0 || !selected ? (
        <EmptyState
          icon={Target}
          title="No sales campaigns yet"
          description="Start a campaign to pitch one of your products at the clients already in the CRM."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 items-start">
          <div className="space-y-3">
            {salesCampaigns.map((campaign) => {
              const isActive = campaign.id === selected.id;
              return (
                <button
                  key={campaign.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(campaign.id);
                    setNotice(null);
                  }}
                  className={`w-full text-left bg-white rounded-xl border p-4 transition-colors ${
                    isActive
                      ? "border-[#0066cc] ring-1 ring-[#0066cc]/20"
                      : "border-slate-200/80 hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {campaign.name}
                    </span>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold ${campaignStatusBadge[campaign.status]}`}
                    >
                      {campaign.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1.5 line-clamp-2">
                    {campaign.productFocus}
                  </p>
                  <div className="flex items-center justify-between mt-3 text-xs text-slate-400">
                    <span>{campaign.owner}</span>
                    <span className="tabular-nums">
                      {campaign.pool.length} in pool
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="bg-white rounded-xl border border-slate-200/80 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-semibold text-slate-900">{selected.name}</h3>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${campaignStatusBadge[selected.status]}`}
                  >
                    {selected.status}
                  </span>
                </div>
                <p className="text-sm text-slate-500 mt-1">{selected.productFocus}</p>
              </div>
              {selected.pitchDeckUrl ? (
                <a
                  href={selected.pitchDeckUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0066cc] hover:text-[#0052a3]"
                >
                  <ExternalLink size={14} /> Open Pitch Deck
                </a>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-sm text-slate-400">
                  <FileText size={14} /> No pitch deck
                </span>
              )}
            </div>

            <dl className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
              <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Owner
                </dt>
                <dd className="text-slate-800 font-medium mt-0.5">{selected.owner}</dd>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Pool
                </dt>
                <dd className="text-slate-800 font-medium mt-0.5 tabular-nums">
                  {selected.pool.length} client{selected.pool.length === 1 ? "" : "s"}
                </dd>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Updated
                </dt>
                <dd className="text-slate-800 font-medium mt-0.5 tabular-nums">
                  {formatDay(selected.updatedAt)}
                </dd>
              </div>
            </dl>

            <div className="mt-6 border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-800 inline-flex items-center gap-2">
                  <Users size={15} /> Pool
                </h4>
                <span className="text-xs text-slate-400 tabular-nums">
                  {selected.pool.length} client{selected.pool.length === 1 ? "" : "s"}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <select
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  className={`${inputClass} sm:w-72`}
                >
                  <option value="">Choose a CRM client</option>
                  {clients.map((client) => (
                    <option key={client.id} value={client.id}>
                      {client.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handlePull}
                  disabled={!chosenClient || chosenIsPooled}
                  className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#0066cc] hover:bg-[#0052a3] text-white rounded-lg text-sm font-medium disabled:bg-slate-200 disabled:text-slate-400 disabled:hover:bg-slate-200"
                >
                  <Plus size={14} /> Pull CRM Client into Pool
                </button>
              </div>

              {chosenClient && chosenIsPooled ? (
                <p className="mt-2 text-xs text-slate-400">
                  {chosenClient.name} is already in this pool.
                </p>
              ) : null}
              {notice ? <p className="mt-2 text-xs text-[#0066cc]">{notice}</p> : null}

              {selected.pool.length === 0 ? (
                <div className="mt-4 rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 py-6 text-center">
                  <p className="text-sm font-medium text-slate-600">
                    No clients in this pool yet
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    Pull a CRM client in to start working this pitch.
                  </p>
                </div>
              ) : (
                <ul className="mt-4 divide-y divide-slate-100">
                  {selected.pool.map((entry) => {
                    const isFinal = entry.stage === "Quoted";
                    const step = STAGE_ORDER.indexOf(entry.stage) + 1;
                    return (
                      <li
                        key={entry.clientEntityId}
                        className="flex flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {entry.clientName}
                          </p>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Added{" "}
                            <span className="tabular-nums">{formatDay(entry.addedAt)}</span>
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${stageBadge[entry.stage]}`}
                          >
                            {entry.stage}
                          </span>
                          <span className="text-xs text-slate-400 tabular-nums">
                            {step}/{STAGE_ORDER.length}
                          </span>
                          {isFinal ? (
                            <button
                              type="button"
                              disabled
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 cursor-not-allowed"
                            >
                              Quoted
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleAdvance(entry.clientEntityId)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#0066cc] hover:text-[#0052a3]"
                            >
                              Advance Stage <ArrowRight size={13} />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {dialogOpen ? (
        <NewCampaignDialog
          onClose={() => setDialogOpen(false)}
          onCreate={handleCreate}
        />
      ) : null}
    </div>
  );
};

interface NewCampaignDialogProps {
  onClose: () => void;
  onCreate: (input: NewSalesCampaignInput) => void;
}

/** Raise a new sales campaign by hand — name, product, owner and deck. */
const NewCampaignDialog = ({ onClose, onCreate }: NewCampaignDialogProps) => {
  const [name, setName] = useState("");
  const [productFocus, setProductFocus] = useState("");
  const [owner, setOwner] = useState("");
  const [pitchDeckUrl, setPitchDeckUrl] = useState("");
  const [status, setStatus] = useState<NewSalesCampaignInput["status"]>("Planning");
  const [error, setError] = useState<string | null>(null);

  // Escape closes the dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!name.trim() || !productFocus.trim() || !owner.trim()) {
      setError("Name, product focus and owner are all needed.");
      return;
    }
    onCreate({
      name: name.trim(),
      productFocus: productFocus.trim(),
      owner: owner.trim(),
      pitchDeckUrl: pitchDeckUrl.trim() || undefined,
      status,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-sales-campaign-title"
        className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between flex-shrink-0">
          <h3 id="new-sales-campaign-title" className="text-lg font-bold text-slate-800">
            New Sales Campaign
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

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-auto scrollbar-thin p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <DialogLabel htmlFor="sc-name" required>
                Campaign name
              </DialogLabel>
              <input
                id="sc-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Q1 2027 Smart Packaging Push"
                className={inputClass}
              />
            </div>
            <div className="sm:col-span-2">
              <DialogLabel htmlFor="sc-focus" required>
                Product focus
              </DialogLabel>
              <input
                id="sc-focus"
                type="text"
                required
                value={productFocus}
                onChange={(e) => setProductFocus(e.target.value)}
                placeholder="What is being sold"
                className={inputClass}
              />
            </div>
            <DialogLabel htmlFor="sc-owner" required>
              Owner
            </DialogLabel>
            <input
              id="sc-owner"
              type="text"
              required
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              placeholder="Who is running it"
              className={inputClass}
            />
            <DialogLabel htmlFor="sc-status">Status</DialogLabel>
            <select
              id="sc-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as NewSalesCampaignInput["status"])}
              className={inputClass}
            >
              <option value="Planning">Planning</option>
              <option value="Active">Active</option>
              <option value="Completed">Completed</option>
            </select>
            <div className="sm:col-span-2">
              <DialogLabel htmlFor="sc-deck" hint="optional">
                Pitch deck URL
              </DialogLabel>
              <input
                id="sc-deck"
                type="url"
                value={pitchDeckUrl}
                onChange={(e) => setPitchDeckUrl(e.target.value)}
                placeholder="https://"
                className={inputClass}
              />
            </div>
          </div>

          <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-end gap-2 flex-shrink-0">
            {error ? <p className="text-sm text-rose-600 mr-auto">{error}</p> : null}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0066cc] hover:bg-[#0052a3] text-white rounded-lg text-sm font-medium"
            >
              <Plus size={14} /> Create campaign
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const DialogLabel = ({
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
    {hint ? (
      <span className="text-[10px] font-normal text-slate-400 normal-case">{hint}</span>
    ) : null}
  </label>
);

export default SalesCampaignsPage;
