import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { MessageCircleQuestion, X } from "lucide-react";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import type { ReviewQuestionReason, SettlementRecord } from "@/types";

interface AskQuestionDialogProps {
  settlement: SettlementRecord;
  onClose: () => void;
}

/** The reasons a settlement goes back to a colleague, in plain words. */
const REASONS: { id: ReviewQuestionReason; label: string }[] = [
  { id: "renegotiate_price", label: "Renegotiate final price" },
  { id: "supporting_doc", label: "Extra supporting document required" },
  { id: "other", label: "Other clarification" },
];

/** The departments a question can be routed to. */
const DEPARTMENTS = ["Sales", "Procurement", "Marketing", "Finance"];

const inputClass =
  "w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none";

/**
 * Send a settlement back for more detail.
 *
 * The record moves to "Needs Info" rather than being approved on a guess.
 * It stays editable at that stage, and the question stays on the record even
 * after it is answered, so the ledger keeps the reason it went back.
 */
const AskQuestionDialog = ({ settlement, onClose }: AskQuestionDialogProps) => {
  const { requestSettlementReview } = useSettlements();
  const { getByType } = useCrmEntities();
  const uid = useId();

  const staff = useMemo(
    () => getByType("staff").filter((entity) => entity.status === "active"),
    [getByType],
  );

  const [assignee, setAssignee] = useState<string>("");
  const [reason, setReason] = useState<ReviewQuestionReason>("renegotiate_price");
  const [note, setNote] = useState<string>("");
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
    if (!assignee.trim()) {
      setError("Who should answer this?");
      return;
    }
    requestSettlementReview(settlement.id, {
      assignee: assignee.trim(),
      reason,
      note: note.trim(),
    });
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
            <span className="p-2 rounded-lg bg-orange-100 text-orange-700">
              <MessageCircleQuestion size={16} />
            </span>
            <div>
              <h3 className="text-lg font-semibold text-slate-900">Ask a question</h3>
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
            <label
              htmlFor={uid + "-assignee"}
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              Who should answer this?
            </label>
            <input
              id={uid + "-assignee"}
              value={assignee}
              onChange={(event) => setAssignee(event.target.value)}
              placeholder="A name, or a department"
              className={inputClass}
            />
            <div className="flex flex-wrap gap-2 mt-2">
              {staff.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => setAssignee(person.name)}
                  className={
                    "px-2.5 py-1 text-xs font-medium rounded-full border transition-colors " +
                    (assignee === person.name
                      ? "bg-[#0066cc] text-white border-[#0066cc]"
                      : "bg-white text-slate-600 border-slate-200 hover:border-slate-400")
                  }
                >
                  {person.name}
                </button>
              ))}
              {DEPARTMENTS.map((department) => (
                <button
                  key={department}
                  type="button"
                  onClick={() => setAssignee(department)}
                  className={
                    "px-2.5 py-1 text-xs font-medium rounded-full border transition-colors " +
                    (assignee === department
                      ? "bg-[#0066cc] text-white border-[#0066cc]"
                      : "bg-white text-slate-600 border-slate-200 hover:border-slate-400")
                  }
                >
                  {department}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor={uid + "-reason"}
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              Why are you sending it back?
            </label>
            <select
              id={uid + "-reason"}
              value={reason}
              onChange={(event) => setReason(event.target.value as ReviewQuestionReason)}
              className={inputClass}
            >
              {REASONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor={uid + "-note"}
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              Note
            </label>
            <textarea
              id={uid + "-note"}
              rows={3}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="What exactly do you need to know or change?"
              className={inputClass}
            />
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
            className="px-4 py-2 bg-[#0066cc] text-white text-sm font-medium rounded-lg hover:bg-[#0052a3]"
          >
            Send question
          </button>
        </div>
      </form>
    </div>
  );
};

export default AskQuestionDialog;
