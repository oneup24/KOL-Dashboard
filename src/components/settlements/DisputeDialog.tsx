import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { ShieldAlert, X } from "lucide-react";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import type { SettlementRecord } from "@/types";

interface DisputeDialogProps {
  settlement: SettlementRecord;
  onClose: () => void;
}

/** The reasons a client raises an invoice. */
const DISPUTE_REASONS = [
  "Damaged goods on delivery",
  "Quantity mismatch",
  "Price disagreement",
  "Deliverables not met",
  "Other",
];

const inputClass =
  "w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none";

/**
 * Flag an invoice as disputed.
 *
 * A dispute means the money is in question, so the normal WhatsApp chase is
 * paused until somebody has looked into it. An owner is assigned so the
 * dispute does not sit with nobody.
 */
const DisputeDialog = ({ settlement, onClose }: DisputeDialogProps) => {
  const { flagDispute } = useSettlements();
  const { getByType } = useCrmEntities();
  const uid = useId();

  const staff = useMemo(
    () => getByType("staff").filter((entity) => entity.status === "active"),
    [getByType],
  );

  const [owner, setOwner] = useState<string>("");
  const [reason, setReason] = useState<string>(DISPUTE_REASONS[0]);
  const [error, setError] = useState<string | null>(null);

  // Escape closes the dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!owner.trim()) {
      setError("Who is following this up?");
      return;
    }
    flagDispute(settlement.id, { reason: reason.trim(), owner: owner.trim() });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between px-6 py-4 border-b border-slate-100">
          <div className="flex items-start gap-2.5">
            <span className="p-2 rounded-lg bg-rose-100 text-rose-700">
              <ShieldAlert size={16} />
            </span>
            <div>
              <h3 className="text-lg font-semibold text-slate-900">Flag a dispute</h3>
              <p className="text-sm text-slate-500 mt-0.5">
                {settlement.id} · {settlement.entityName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-slate-400 hover:text-slate-600 shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <div>
            <label htmlFor={uid + "-owner"} className="block text-xs font-medium text-slate-600 mb-1">
              Follow-up owner
            </label>
            <input
              id={uid + "-owner"}
              value={owner}
              onChange={(event) => setOwner(event.target.value)}
              placeholder="Who is picking this up?"
              className={inputClass}
            />
            {staff.length > 0 ? (
              <div className="flex flex-wrap gap-2 mt-2">
                {staff.map((person) => (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => setOwner(person.name)}
                    className={
                      "px-2.5 py-1 text-xs font-medium rounded-full border transition-colors " +
                      (owner === person.name
                        ? "bg-[#0066cc] text-white border-[#0066cc]"
                        : "bg-white text-slate-600 border-slate-200 hover:border-slate-400")
                    }
                  >
                    {person.name}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div>
            <label
              htmlFor={uid + "-reason"}
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              What is being disputed?
            </label>
            <select
              id={uid + "-reason"}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className={inputClass}
            >
              {DISPUTE_REASONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <p className="text-xs text-slate-500">
            Chasing this invoice pauses until the dispute is resolved.
          </p>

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
            className="px-4 py-2 bg-[#0066cc] text-white text-sm font-medium rounded-lg hover:bg-[#0052a3]"
          >
            Flag dispute
          </button>
        </div>
      </form>
    </div>
  );
};

export default DisputeDialog;
