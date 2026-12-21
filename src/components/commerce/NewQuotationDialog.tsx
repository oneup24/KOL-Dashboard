import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useCommerce } from "@/context/CommerceContext";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { computeOrderTotals, stockIn, warehouseName } from "@/utils/commerceRules";
import { formatHkd } from "@/utils/format";
import type { CommerceLineItem, CrmEntity } from "@/types";

interface NewQuotationDialogProps {
  onClose: () => void;
  /** Pre-selects a client when raised from the client drawer. */
  initialClientId?: string;
}

interface DraftLine {
  sku: string;
  quantity: string;
}

const inputClass =
  "w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none";

const emptyLine: DraftLine = { sku: "", quantity: "1" };

/**
 * Raise a quotation.
 *
 * The client comes from the CRM depot rather than being typed, so a quotation
 * can always be traced back to one record. Prices and costs are read off the
 * catalogue at this moment — the context snapshots them onto the order, which
 * is why a later price change never rewrites a quotation already sent.
 */
const NewQuotationDialog = ({ onClose, initialClientId }: NewQuotationDialogProps) => {
  const { documentProfile } = useAuth();
  const { products, warehouses, createOrder } = useCommerce();
  const { getByType, getEntityById } = useCrmEntities();
  const uid = useId();

  const clients = useMemo<CrmEntity[]>(() => {
    const active = getByType("client").filter((entity) => entity.status === "active");
    if (!initialClientId || active.some((entity) => entity.id === initialClientId)) {
      return active;
    }
    const initial = getEntityById(initialClientId);
    return initial ? [initial, ...active] : active;
  }, [getByType, getEntityById, initialClientId]);

  const [clientId, setClientId] = useState<string>(initialClientId ?? "");
  const [warehouseId, setWarehouseId] = useState<string>(warehouses[0]?.id ?? "");
  const [referenceNo, setReferenceNo] = useState<string>(
    documentProfile.templates.quotation.prefix,
  );
  const [lines, setLines] = useState<DraftLine[]>([{ ...emptyLine }]);
  const [notes, setNotes] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  // Default to the first client once the depot has hydrated.
  useEffect(() => {
    if (!clientId && clients.length > 0) setClientId(clients[0].id);
  }, [clientId, clients]);

  // Escape closes the dialog, matching the settlement dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  /** The lines as priced order items, for the live margin preview. */
  const pricedLines = useMemo<CommerceLineItem[]>(() => {
    const priced: CommerceLineItem[] = [];
    for (const line of lines) {
      const product = products.find((candidate) => candidate.sku === line.sku);
      const quantity = Math.max(0, Math.floor(Number(line.quantity) || 0));
      if (!product || quantity <= 0) continue;
      priced.push({
        sku: product.sku,
        name: product.name,
        quantity,
        unitPriceHkd: product.unitPriceHkd,
        unitCostHkd: product.unitCostHkd,
      });
    }
    return priced;
  }, [lines, products]);

  const totals = useMemo(() => computeOrderTotals(pricedLines), [pricedLines]);

  const updateLine = (index: number, patch: Partial<DraftLine>) => {
    setLines((prev) =>
      prev.map((line, position) => (position === index ? { ...line, ...patch } : line)),
    );
  };

  const addLine = () => setLines((prev) => [...prev, { ...emptyLine }]);

  const removeLine = (index: number) =>
    setLines((prev) =>
      prev.length === 1 ? prev : prev.filter((_, position) => position !== index),
    );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const client = clients.find((candidate) => candidate.id === clientId);
    if (!client) {
      setError("Pick the client this quotation is for.");
      return;
    }
    if (pricedLines.length === 0) {
      setError("Add at least one SKU with a quantity above zero.");
      return;
    }
    createOrder({
      orderType: "quotation",
      clientEntityId: client.id,
      clientName: client.name,
      warehouseId,
      lines: pricedLines.map((line) => ({ sku: line.sku, quantity: line.quantity })),
      notes: notes.trim() || undefined,
      referenceNo: referenceNo.trim() || undefined,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h3 className="text-lg font-bold text-slate-800">New quotation</h3>
            <p className="text-sm text-slate-500 mt-0.5">
              Prices come from the catalogue now and are frozen onto the quotation.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-slate-400 hover:text-slate-600"
          >
            <X size={20} />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor={uid + "-client"}
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Client
              </label>
              <select
                id={uid + "-client"}
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
                className={inputClass}
              >
                {clients.length === 0 ? <option value="">No client on file</option> : null}
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor={uid + "-warehouse"}
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Fulfil from
              </label>
              <select
                id={uid + "-warehouse"}
                value={warehouseId}
                onChange={(event) => setWarehouseId(event.target.value)}
                className={inputClass}
              >
                {warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>
                    {warehouse.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor={uid + "-reference"}
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Reference No.
              </label>
              <input
                id={uid + "-reference"}
                type="text"
                value={referenceNo}
                onChange={(event) => setReferenceNo(event.target.value)}
                placeholder={documentProfile.templates.quotation.prefix + "001"}
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="block text-xs font-medium text-slate-600">Line items</span>
              <button
                type="button"
                onClick={addLine}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <Plus size={14} />
                Add line
              </button>
            </div>

            <div className="space-y-2">
              {lines.map((line, index) => {
                const product = products.find((candidate) => candidate.sku === line.sku);
                const available = product ? stockIn(product, warehouseId) : 0;
                const quantity = Math.max(0, Math.floor(Number(line.quantity) || 0));
                return (
                  <div key={index} className="flex items-start gap-2">
                    <div className="flex-1">
                      <select
                        aria-label={"SKU for line " + String(index + 1)}
                        value={line.sku}
                        onChange={(event) => updateLine(index, { sku: event.target.value })}
                        className={inputClass}
                      >
                        <option value="">Choose a SKU</option>
                        {products
                          .filter((candidate) => candidate.status === "active")
                          .map((candidate) => (
                            <option key={candidate.sku} value={candidate.sku}>
                              {candidate.sku} — {candidate.name}
                            </option>
                          ))}
                      </select>
                      {product ? (
                        <p className="text-xs text-slate-500 mt-1">
                          {formatHkd(product.unitPriceHkd)} · {String(available)} at{" "}
                          {warehouseName(warehouseId)}
                          {quantity > available ? (
                            <span className="text-amber-600">
                              {" "}
                              — short by {String(quantity - available)}
                            </span>
                          ) : null}
                        </p>
                      ) : null}
                    </div>

                    <input
                      type="number"
                      min={0}
                      step={1}
                      aria-label={"Quantity for line " + String(index + 1)}
                      value={line.quantity}
                      onChange={(event) => updateLine(index, { quantity: event.target.value })}
                      className="w-24 px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
                    />

                    <button
                      type="button"
                      onClick={() => removeLine(index)}
                      disabled={lines.length === 1}
                      aria-label={"Remove line " + String(index + 1)}
                      className="mt-2.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 disabled:hover:text-slate-400"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor={uid + "-notes"}
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              Notes
            </label>
            <textarea
              id={uid + "-notes"}
              rows={2}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Delivery terms, campaign context, anything the client agreed."
              className={inputClass}
            />
          </div>

          <div className="bg-slate-50 border border-slate-100 rounded-lg px-4 py-3 grid grid-cols-3 gap-3 text-center">
            <div>
              <p className="text-xs text-slate-500">Total</p>
              <p className="text-sm font-semibold text-slate-800">{formatHkd(totals.totalHkd)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Cost</p>
              <p className="text-sm font-semibold text-slate-800">{formatHkd(totals.costHkd)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Margin</p>
              <p className="text-sm font-semibold text-slate-800">{String(totals.marginPct)}%</p>
            </div>
          </div>

          {error ? <p className="text-sm text-rose-600">{error}</p> : null}
        </div>

        <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-xl">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800"
          >
            Create quotation
          </button>
        </div>
      </form>
    </div>
  );
};

export default NewQuotationDialog;
