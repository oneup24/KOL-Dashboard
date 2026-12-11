import { useState } from "react";
import { Activity, BarChart3 } from "lucide-react";
import BossActionCenter from "@/components/overview/BossActionCenter";
import BusinessPulse from "@/components/overview/BusinessPulse";
import PageHeader from "@/components/shared/PageHeader";

type OverviewTab = "action" | "pulse";

const tabs: { id: OverviewTab; label: string; icon: typeof Activity }[] = [
  { id: "action", label: "Boss Action Center", icon: Activity },
  { id: "pulse", label: "Business Pulse", icon: BarChart3 },
];

/**
 * The boss's landing screen.
 *
 * Two tabs, split by what they are for. The Action Center is only the things
 * that need a decision today; the Business Pulse is how the business is
 * doing. Reach and engagement numbers used to sit at the top of this page
 * and were removed — they cannot be acted on, and they buried the figures
 * that can.
 */
const OverviewPage = () => {
  const [tab, setTab] = useState<OverviewTab>("action");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Boss Overview"
        description="What needs a decision today, and how the business is doing."
      />

      <div className="flex flex-wrap gap-2">
        {tabs.map((entry) => {
          const Icon = entry.icon;
          const active = tab === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              aria-pressed={active}
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border transition-colors ${
                active
                  ? "bg-[#0066cc] text-white border-[#0066cc]"
                  : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
              }`}
            >
              <Icon size={16} />
              {entry.label}
            </button>
          );
        })}
      </div>

      {tab === "action" ? <BossActionCenter /> : <BusinessPulse />}
    </div>
  );
};

export default OverviewPage;
