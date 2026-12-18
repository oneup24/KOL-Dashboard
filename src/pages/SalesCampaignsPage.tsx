import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowRight,
  ExternalLink,
  FileText,
  Plus,
  Target,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import EmptyState from "@/components/shared/EmptyState";
import PageHeader from "@/components/shared/PageHeader";
import EntityDetailDrawer from "@/components/crm/EntityDetailDrawer";
import EntityDialog from "@/components/crm/EntityDialog";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import {
  SALES_STAGE_ORDER,
  useSalesCampaigns,
  type NewSalesCampaignInput,
} from "@/context/SalesCampaignsContext";
import { formatDay, formatHkd } from "@/utils/format";
import type {
  CrmEntity,
  SalesCampaign,
  SalesCampaignStage,
  SalesPoolEntry,
} from "@/types";

/** Slate while it is early, Action Blue once it is quoted, emerald when confirmed. */
const stageBadge: Record<SalesCampaignStage, string> = {
  Target: "bg-slate-100 text-slate-600",
  "Pitch Sent": "bg-slate-200 text-slate-700",
  Interested: "bg-[#0066cc]/10 text-[#0066cc]",
  Quoted: "bg-[#0066cc] text-white",
  Confirmed: "bg-emerald-600 text-white",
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
 * pool of CRM clients being pitched, expected vs actual revenue, and how far
 * each client has got. Nothing here is about creators — this is winning a
 * customer.
 */
const SalesCampaignsPage = () => {
  const {
    salesCampaigns,
    createSalesCampaign,
    addClientToPool,
    advanceClientStage,
    updatePoolEntry,
    removeClientFromPool,
  } = useSalesCampaigns();
  const { getByType, getEntityById } = useCrmEntities();

  const clients = useMemo(() => getByType("client"), [getByType]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [newClientOpen, setNewClientOpen] = useState(false);
  const [clientId, setClientId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [drawerClientId, setDrawerClientId] = useState<string | null>(null);

  const selected = useMemo<SalesCampaign | undefined>(() => {
    if (salesCampaigns.length === 0) return undefined;
    return salesCampaigns.find((campaign) => campaign.id === selectedId) ?? salesCampaigns[0];
  }, [salesCampaigns, selectedId]);

  /** The clients already working this pitch — they cannot be pulled in twice. */
  const pooledIds = useMemo(
    () => new Set((selected?.pool ?? []).map((entry) => entry.clientEntityId)),
    [selected],
  );

  /** Expected revenue is what is Quoted; actual revenue is what is Confirmed. */
  const revenue = useMemo(() => {
    const pool = selected?.pool ?? [];
    let quoted = 0;
    let confirmed = 0;
    let quotedCount = 0;
    let confirmedCount = 0;
    for (const entry of pool) {
      if (entry.stage === "Quoted") {
        quoted += entry.quotedAmountHkd ?? 0;
        quotedCount += 1;
      }
      if (entry.stage === "Confirmed") {
        confirmed += entry.quotedAmountHkd ?? 0;
        confirmedCount += 1;
      }
    }
    return { quoted, confirmed, quotedCount, confirmedCount };
  }, [selected]);

  const chosenClient = clients.find((client) => client.id === clientId);
  const chosenIsPooled = chosenClient ? pooledIds.has(chosenClient.id) : false;
  const drawerEntity = drawerClientId ? (getEntityById(drawerClientId) ?? null) : null;

  const handlePull = () => {
    if (!selected || !chosenClient || chosenIsPooled) return;
    addClientToPool(selected.id, chosenClient);
    setNotice(chosenClient.name + " added to the pool as a target.");
    setClientId("");
  };

  const handleAdvance = (clientEntityId: string) => {
    if (!selected) return;
    advanceClientStage(selected.id, clientEntityId);
  };

  const handleCreate = (input: NewSalesCampaignInput) => {
    const created = createSalesCampaign(input);
    setSelectedId(created.id);
    setNotice(created.name + " created.");
  };

  /** A brand-new client saved inline is pooled into this campaign at once. */
  const handleClientCreated = (created: CrmEntity) => {
    if (!selected) return;
    addClientToPool(selected.id, created);
    setNotice(created.name + " created and added to " + selected.name + ".");
  };

  const handleRemove = (entry: SalesPoolEntry) => {
    if (!selected) return;
    const name = getEntityById(entry.clientEntityId)?.name ?? entry.clientName;
    removeClientFromPool(selected.id, entry.clientEntityId);
    setNotice(name + " removed from the pool.");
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
                  className={
                    "w-full text-left bg-white rounded-xl border p-4 transition-colors " +
                    (isActive
                      ? "border-[#0066cc] ring-1 ring-[#0066cc]/20"
                      : "border-slate-200/80 hover:border-slate-300")
                  }
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {campaign.name}
                    </span>
                    <span
                      className={
                        "shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold " +
                        campaignStatusBadge[campaign.status]
                      }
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

          <div className="bg-white rounded-xl border border-slate-200/80 p-5 min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-semibold text-slate-900">{selected.name}</h3>
                  <span
                    className={
                      "px-2 py-0.5 rounded-full text-[11px] font-semibold " +
                      campaignStatusBadge[selected.status]
                    }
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

            {/* Expected vs actual revenue */}
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-[#0066cc]/20 bg-[#0066cc]/5 px-4 py-3">
                <p className="text-[11px] uppercase tracking-wider text-[#0066cc] font-semibold">
                  Expected Revenue (Quoted)
                </p>
                <p className="text-xl font-bold text-[#0066cc] tabular-nums mt-0.5">
                  {formatHkd(revenue.quoted)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {revenue.quotedCount} client{revenue.quotedCount === 1 ? "" : "s"} quoted
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                <p className="text-[11px] uppercase tracking-wider text-emerald-700 font-semibold">
                  Actual Revenue (Confirmed)
                </p>
                <p className="text-xl font-bold text-emerald-700 tabular-nums mt-0.5">
                  {formatHkd(revenue.confirmed)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {revenue.confirmedCount} client{revenue.confirmedCount === 1 ? "" : "s"} confirmed
                </p>
              </div>
            </div>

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
                  aria-label="Choose a CRM client"
                  className={inputClass + " sm:w-64"}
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
                <button
                  type="button"
                  onClick={() => setNewClientOpen(true)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
                >
                  <UserPlus size={14} /> New Client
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
                    Pull a CRM client in, or create a new client, to start working this pitch.
                  </p>
                </div>
              ) : (
                <ul className="mt-4 divide-y divide-slate-100">
                  {selected.pool.map((entry) => (
                    <PoolRow
                      key={entry.clientEntityId}
                      entry={entry}
                      clientEntity={getEntityById(entry.clientEntityId)}
                      stageIndex={Math.max(0, SALES_STAGE_ORDER.indexOf(entry.stage))}
                      totalStages={SALES_STAGE_ORDER.length}
                      onOpenClient={(id) => setDrawerClientId(id)}
                      onStageChange={(stage) =>
                        updatePoolEntry(selected.id, entry.clientEntityId, { stage })
                      }
                      onAdvance={() => handleAdvance(entry.clientEntityId)}
                      onValueChange={(value) =>
                        updatePoolEntry(selected.id, entry.clientEntityId, {
                          quotedAmountHkd: value,
                        })
                      }
                      onRemove={() => handleRemove(entry)}
                    />
                  ))}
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

      {newClientOpen ? (
        <EntityDialog
          type="client"
          entity={null}
          onClose={() => setNewClientOpen(false)}
          onCreated={handleClientCreated}
        />
      ) : null}

      {drawerEntity ? (
        <EntityDetailDrawer
          entity={drawerEntity}
          type="client"
          onClose={() => setDrawerClientId(null)}
        />
      ) : null}
    </div>
  );
};

interface PoolRowProps {
  entry: SalesPoolEntry;
  clientEntity?: CrmEntity;
  stageIndex: number;
  totalStages: number;
  onOpenClient: (clientEntityId: string) => void;
  onStageChange: (stage: SalesCampaignStage) => void;
  onAdvance: () => void;
  onValueChange: (value: number | undefined) => void;
  onRemove: () => void;
}

/** One pooled client: clickable to the drawer, stage, value and quick advance. */
const PoolRow = ({
  entry,
  clientEntity,
  stageIndex,
  totalStages,
  onOpenClient,
  onStageChange,
  onAdvance,
  onValueChange,
  onRemove,
}: PoolRowProps) => {
  const stored = entry.quotedAmountHkd;
  const [amountDraft, setAmountDraft] = useState(
    stored === undefined ? "" : String(stored),
  );

  // Keep the draft in step when the stored value changes elsewhere, without
  // normalising what the founder is mid-way through typing ("5000.").
  useEffect(() => {
    setAmountDraft((prev) => {
      if (stored === undefined) return prev === "" ? prev : "";
      if (prev.trim() === "" || Number(prev) !== stored) return String(stored);
      return prev;
    });
  }, [stored]);

  const handleAmountChange = (raw: string) => {
    setAmountDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      onValueChange(undefined);
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed >= 0) onValueChange(parsed);
  };

  const name = clientEntity?.name ?? entry.clientName;
  const isConfirmed = entry.stage === "Confirmed";
  const valueTone =
    entry.stage === "Confirmed"
      ? "border-emerald-400 ring-1 ring-emerald-200"
      : entry.stage === "Quoted"
        ? "border-[#0066cc] ring-1 ring-[#0066cc]/20"
        : "border-slate-200";

  const header = (
    <>
      <span className="block text-sm font-medium text-slate-900 truncate group-hover:text-[#0066cc] group-hover:underline">
        {name}
      </span>
      <span className="block text-xs text-slate-400 mt-0.5">
        Added <span className="tabular-nums">{formatDay(entry.addedAt)}</span>
        <span className="mx-1.5">·</span>
        <span className="tabular-nums">
          {stageIndex + 1}/{totalStages}
        </span>
      </span>
    </>
  );

  return (
    <li className="py-3.5">
      <div className="flex flex-col lg:flex-row lg:items-center gap-3">
        {clientEntity ? (
          <button
            type="button"
            onClick={() => onOpenClient(entry.clientEntityId)}
            className="group min-w-0 flex-1 text-left"
          >
            {header}
          </button>
        ) : (
          <div className="min-w-0 flex-1">{header}</div>
        )}

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={entry.stage}
            onChange={(event) =>
              onStageChange(event.target.value as SalesCampaignStage)
            }
            aria-label={"Stage for " + name}
            className={
              "px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-transparent outline-none focus:ring-2 focus:ring-slate-200 " +
              stageBadge[entry.stage]
            }
          >
            {SALES_STAGE_ORDER.map((stage) => (
              <option key={stage} value={stage} className="bg-white text-slate-900 font-normal">
                {stage}
              </option>
            ))}
          </select>

          <div className="relative">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-slate-400">
              HK$
            </span>
            <input
              type="number"
              min={0}
              step={100}
              inputMode="decimal"
              value={amountDraft}
              onChange={(event) => handleAmountChange(event.target.value)}
              aria-label={"HKD value for " + name}
              title="Quoted / confirmed value in HKD"
              placeholder="0"
              className={
                "w-32 pl-9 pr-2 py-1.5 rounded-lg border bg-white text-xs font-medium text-slate-900 tabular-nums outline-none focus:ring-2 focus:ring-slate-200 " +
                valueTone
              }
            />
          </div>

          {isConfirmed ? (
            <span className="inline-flex items-center px-1.5 py-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
              Confirmed
            </span>
          ) : (
            <button
              type="button"
              onClick={onAdvance}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0066cc] hover:text-[#0052a3] px-1 py-1.5 whitespace-nowrap"
            >
              Advance <ArrowRight size={13} />
            </button>
          )}

          <button
            type="button"
            onClick={onRemove}
            aria-label={"Remove " + name + " from the pool"}
            title="Remove from pool"
            className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    </li>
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
