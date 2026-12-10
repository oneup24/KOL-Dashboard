import { Receipt, Wallet } from "lucide-react";
import SettlementStatusBadge from "@/components/shared/SettlementStatusBadge";
import { useSettlements } from "@/context/SettlementsContext";
import { formatHkd } from "@/utils/format";
import type { Application, Campaign, Kol, SettlementRecord } from "@/types";

interface ApplicationSettlementSectionProps {
  application: Application;
  campaign: Campaign;
  kol: Kol;
  /** True when the campaign carries a cash fee worth settling. */
  eligible: boolean;
}

/**
 * The settlement hand-off for one application.
 *
 * A campaign that pays cash can raise a payout draft once the work is
 * agreed. A gift campaign has nothing to pay, so no button is shown.
 */
const ApplicationSettlementSection = ({
  application,
  campaign,
  kol,
  eligible,
}: ApplicationSettlementSectionProps) => {
  const { createKolSettlementFromApplication, getById, getByReference } = useSettlements();

  // The settlement is found either by the id the application carries, or by
  // the application id it was raised against.
  const settlement: SettlementRecord | undefined =
    (application.settlementId ? getById(application.settlementId) : undefined) ??
    getByReference(application.id);

  if (!eligible && !settlement) return null;

  const raise = () => {
    createKolSettlementFromApplication({ application, campaign, kol });
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
      <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-3 flex items-center gap-1.5">
        <Receipt size={13} className="text-slate-400" /> Settlement
      </p>

      {settlement ? (
        <div className="flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-800 truncate">
              {settlement.description}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {settlement.id} · {formatHkd(settlement.amountHkd)}
            </p>
          </div>
          <SettlementStatusBadge status={settlement.status} />
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <p className="text-xs text-slate-500 flex-1">
            This campaign pays a cash fee. Raise a payout draft so the amount is tracked
            in the settlements ledger.
          </p>
          <button
            type="button"
            onClick={raise}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 shrink-0"
          >
            <Wallet size={16} /> Create Settlement Draft
          </button>
        </div>
      )}
    </div>
  );
};

export default ApplicationSettlementSection;