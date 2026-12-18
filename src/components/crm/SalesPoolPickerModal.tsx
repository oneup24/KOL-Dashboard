import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Briefcase, X } from "lucide-react";
import { useSalesCampaigns } from "@/context/SalesCampaignsContext";
import type { CrmEntity, SalesCampaign } from "@/types";

interface SalesPoolPickerModalProps {
  client: CrmEntity;
  onClose: () => void;
  /** Called with the chosen campaign's name after the client is added. */
  onAdded: (campaignName: string) => void;
}

const campaignStatusBadge: Record<SalesCampaign["status"], string> = {
  Active: "bg-[#0066cc]/10 text-[#0066cc]",
  Planning: "bg-slate-100 text-slate-600",
  Completed: "bg-slate-200 text-slate-700",
};

/**
 * Lets the founder pick WHICH sales campaign a client joins.
 *
 * The old behaviour silently dumped the client into whichever campaign came
 * first — this modal lists every campaign with its status and whether the
 * client is already in that pool, so the choice is always explicit.
 */
const SalesPoolPickerModal = ({ client, onClose, onAdded }: SalesPoolPickerModalProps) => {
  const { salesCampaigns, addClientToPool } = useSalesCampaigns();

  // Escape closes the modal.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sales-pool-picker-title"
        className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 flex-shrink-0">
          <div className="min-w-0">
            <h3
              id="sales-pool-picker-title"
              className="text-base font-bold text-slate-800 flex items-center gap-2"
            >
              <Briefcase size={16} /> Select Sales Campaign
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              Add {client.name} to a campaign pool
            </p>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-auto scrollbar-thin p-4">
          {salesCampaigns.length === 0 ? (
            <div className="text-center py-8 px-4">
              <p className="text-sm font-medium text-slate-700">No sales campaigns yet</p>
              <p className="text-xs text-slate-400 mt-1">
                Start a campaign before pulling a client into a pool.
              </p>
              <Link
                to="/campaigns/sales"
                onClick={onClose}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-[#0066cc] text-white rounded-lg text-sm font-medium hover:bg-[#0052a3]"
              >
                Create a Sales Campaign first
              </Link>
            </div>
          ) : (
            <ul className="space-y-2">
              {salesCampaigns.map((campaign) => {
                const inPool = campaign.pool.some(
                  (entry) => entry.clientEntityId === client.id,
                );
                return (
                  <li key={campaign.id}>
                    <button
                      type="button"
                      disabled={inPool}
                      onClick={() => {
                        addClientToPool(campaign.id, client);
                        onAdded(campaign.name);
                        onClose();
                      }}
                      className={
                        "w-full text-left rounded-xl border p-3.5 transition-colors " +
                        (inPool
                          ? "border-slate-100 bg-slate-50 cursor-not-allowed"
                          : "border-slate-200 hover:border-[#0066cc] hover:bg-[#0066cc]/5")
                      }
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={
                            "text-sm font-semibold " +
                            (inPool ? "text-slate-500" : "text-slate-900")
                          }
                        >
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
                      {campaign.productFocus ? (
                        <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                          {campaign.productFocus}
                        </p>
                      ) : null}
                      <p
                        className={
                          "text-[11px] font-medium mt-2 " +
                          (inPool ? "text-slate-400" : "text-[#0066cc]")
                        }
                      >
                        {inPool
                          ? "Already in this pool"
                          : "Add " + client.name + " to this campaign"}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};

export default SalesPoolPickerModal;
