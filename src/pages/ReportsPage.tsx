import { useMemo, useState } from "react";
import ExportMenu from "@/components/shared/ExportMenu";
import PageHeader from "@/components/shared/PageHeader";
import BusinessGrowthTimeline from "@/components/reports/BusinessGrowthTimeline";
import ReportCampaignTable from "@/components/reports/ReportCampaignTable";
import ReportChannelChart from "@/components/reports/ReportChannelChart";
import ReportEmptyState from "@/components/reports/ReportEmptyState";
import ReportSummaryCards from "@/components/reports/ReportSummaryCards";
import { useAdSpend } from "@/context/AdSpendContext";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useSettlements } from "@/context/SettlementsContext";
import { useSheets } from "@/context/SheetsContext";
import { formatRoiPct, formatRoas } from "@/utils/adSpend";
import { campaignMetrics, hasReportData } from "@/utils/campaignMetrics";
import type { ExportRow } from "@/utils/export";

/** The two reports the boss reads. */
type ReportTab = "growth" | "roi";

const ReportsPage = () => {
  const { campaigns } = useCampaigns();
  const { applications } = useApplications();
  const { settlements } = useSettlements();
  const { adRows } = useAdSpend();
  const { pushAll } = useSheets();
  const [tab, setTab] = useState<ReportTab>("growth");

  const hasData = useMemo(
    () => hasReportData(campaigns, adRows, settlements),
    [campaigns, adRows, settlements],
  );

  // Live campaign performance — every figure is calculated from the
  // applications, ad rows and settlements in the workspace right now.
  const campaignRows = useMemo<ExportRow[]>(() => {
    return campaigns.map((campaign) => {
      const m = campaignMetrics(campaign, applications, settlements, adRows);
      return {
        Campaign: campaign.name,
        "Campaign code": campaign.campaignCode,
        Status: campaign.status,
        Platform: campaign.platform,
        Region: campaign.region,
        Manager: campaign.manager,
        Product: campaign.productName,
        "Target KOLs": campaign.targetKolCount,
        Applications: m.kolCount,
        Completed: m.completedCount,
        "Progress %": m.progressPct,
        "Budget (HK$)": m.budgetHkd,
        "Actual spend (HK$)": m.actualSpendHkd,
        "Attributed revenue (HK$)": m.revenueHkd,
        ROAS: formatRoas(m.revenueHkd, m.actualSpendHkd),
        "Net ROI": formatRoiPct(m.revenueHkd, m.actualSpendHkd),
        "Apply by": campaign.applicationDeadline,
        "Post start": campaign.postStartDate,
        "Post end": campaign.postEndDate,
        Disclosure: campaign.disclosureText,
        "Public link": "/c/" + campaign.slug,
      };
    });
  }, [campaigns, applications, settlements, adRows]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Consolidated performance, ROAS and net ROI across all campaigns."
        actions={
          <ExportMenu
            rows={campaignRows}
            filename="kol-campaign-report"
            onPushToSheet={() => pushAll("campaigns", campaigns)}
            pushLabel="Push campaigns to sheet"
          />
        }
      />

      {!hasData ? (
        <ReportEmptyState />
      ) : (
        <>
          <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1 w-full sm:w-fit">
            <button
              type="button"
              onClick={() => setTab("growth")}
              className={
                "flex-1 sm:flex-none px-4 py-1.5 text-sm font-medium rounded-md transition-colors " +
                (tab === "growth"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900")
              }
            >
              Growth Timeline
            </button>
            <button
              type="button"
              onClick={() => setTab("roi")}
              className={
                "flex-1 sm:flex-none px-4 py-1.5 text-sm font-medium rounded-md transition-colors " +
                (tab === "roi"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900")
              }
            >
              Marketing &amp; KOL Net ROI
            </button>
          </div>

          {tab === "growth" ? (
            <BusinessGrowthTimeline />
          ) : (
            <>
              <ReportSummaryCards />
              <ReportChannelChart />
              <ReportCampaignTable />
            </>
          )}
        </>
      )}
    </div>
  );
};

export default ReportsPage;
