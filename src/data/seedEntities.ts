import type { CrmEntity } from "@/types";

/**
 * Sample CRM entities for the unified depot — the non-KOL side of the
 * business (clients, suppliers, staff).
 *
 * Staff records carry a monthly payout amount and a payout day so the
 * recurring payout run can be generated from them. That is operational
 * cashflow tracking only — statutory payroll is handled in Xero by the
 * CPA, and nothing here calculates it.
 */
export const seedEntities: CrmEntity[] = [
  {
    id: "ENT-CLI-001",
    type: "client",
    name: "Lam & Co. Trading Ltd",
    contactPerson: "Nancy Lam",
    whatsapp: "+852 9234 5678",
    email: "nancy@lamco.hk",
    status: "active",
    tags: ["F&B", "Trading"],
    category: "Trading",
    historicalAmountHkd: 240000,
    notes: "Sells 3 own-brand SKUs in Causeway Bay and Tsim Sha Tsui.",
    createdAt: "2026-11-02T09:00:00.000Z",
    updatedAt: "2026-11-02T09:00:00.000Z",
  },
  {
    id: "ENT-CLI-002",
    type: "client",
    name: "Nimbus Beauty Group",
    contactPerson: "Priscilla Wong",
    whatsapp: "+852 9876 5432",
    email: "priscilla@nimbusbeauty.hk",
    status: "active",
    tags: ["Beauty", "Brand"],
    category: "Beauty",
    historicalAmountHkd: 180000,
    notes: "Runs its own creator programme; we supply KOLs for launches.",
    createdAt: "2026-11-14T09:00:00.000Z",
    updatedAt: "2026-11-14T09:00:00.000Z",
  },
  {
    id: "ENT-SUP-001",
    type: "supplier",
    name: "Pinnacle Packaging Ltd",
    contactPerson: "Ken Ho",
    whatsapp: "+852 6111 2233",
    email: "ken@pinnaclepack.hk",
    status: "active",
    tags: ["Packaging"],
    category: "Packaging",
    folderUrl: "https://drive.google.com/drive/folders/legionone-pinnacle-packaging",
    historicalAmountHkd: 96000,
    notes: "Kraft boxes and mailers. 14-day lead time on print runs.",
    createdAt: "2026-10-20T09:00:00.000Z",
    updatedAt: "2026-10-20T09:00:00.000Z",
  },
  {
    id: "ENT-SUP-002",
    type: "supplier",
    name: "Islandwide Logistics Services",
    contactPerson: "Maggie Chan",
    whatsapp: "+852 6222 3344",
    email: "maggie@islandwidelog.hk",
    status: "active",
    tags: ["Logistics", "Warehouse"],
    category: "Logistics",
    folderUrl: "https://drive.google.com/drive/folders/legionone-islandwide-logistics",
    historicalAmountHkd: 42000,
    notes: "Picks up KOL samples from our Causeway Bay store.",
    createdAt: "2026-10-28T09:00:00.000Z",
    updatedAt: "2026-10-28T09:00:00.000Z",
  },
  {
    id: "ENT-STF-001",
    type: "staff",
    name: "Chloe Ng",
    contactPerson: "Chloe Ng",
    whatsapp: "+852 6333 4455",
    email: "chloe@legionone.hk",
    status: "active",
    tags: ["Campaign Manager"],
    notes: "Runs the KOL roster and briefs.",
    payoutDetails: {
      method: "bank_transfer",
      accountName: "Chloe Ng",
      accountRef: "012-345678-901",
      bankName: "HSBC",
      monthlyBaseAmount: 31300,
      payoutDayOfMonth: 28,
    },
    /*
     * Manual operational records, entered by the founder or the CPA.
     * Nothing here is computed from a statutory rule — LegionOne does not
     * calculate MPF, contribution caps or continuous-contract entitlements.
     */
    staffPayoutBreakdown: {
      baseSalaryHkd: 24000,
      commissionHkd: 4500,
      travelAllowanceHkd: 1500,
      pettyCashHkd: 2500,
      mpfEmployerHkd: 1200,
      mpfEmployeeHkd: 1200,
    },
    staffProfile: {
      roleTitle: "Campaign Manager",
      hireDate: "2024-03-18",
      jobDescription:
        "Runs the KOL roster end to end — briefs, shortlists, timelines and client reporting for every campaign.",
      insurancePlan: "Group Life + Work Injury · AIA #GL-8821",
      medicalPlan: "Outpatient + Dental Tier A",
      appraisalSummary:
        "Reliable and fast with KOL outreach. 2026 review: consistently on top of multi-campaign weeks; next goal is handing over content QA.",
      aiRoleNote:
        "Reference only — carries three live campaigns and the entire KOL shortlist. Worth splitting brief-writing from roster management.",
    },
    createdAt: "2026-09-01T09:00:00.000Z",
    updatedAt: "2026-09-01T09:00:00.000Z",
  },
  {
    id: "ENT-STF-002",
    type: "staff",
    name: "Marco Leung",
    contactPerson: "Marco Leung",
    whatsapp: "+852 6444 5566",
    email: "marco@legionone.hk",
    status: "active",
    tags: ["Content Producer"],
    notes: "Edits KOL video content and handles product pickup.",
    payoutDetails: {
      method: "fps",
      accountName: "Marco Leung",
      accountRef: "99887766",
      monthlyBaseAmount: 22300,
      payoutDayOfMonth: 28,
    },
    /*
     * Manual operational records, entered by the founder or the CPA.
     * Nothing here is computed from a statutory rule — LegionOne does not
     * calculate MPF, contribution caps or continuous-contract entitlements.
     */
    staffPayoutBreakdown: {
      baseSalaryHkd: 18000,
      commissionHkd: 2200,
      travelAllowanceHkd: 1200,
      pettyCashHkd: 1800,
      mpfEmployerHkd: 900,
      mpfEmployeeHkd: 900,
    },
    staffProfile: {
      roleTitle: "Content Producer",
      hireDate: "2025-01-06",
      jobDescription:
        "Edits KOL video content and handles product pickup, sample logging and delivery.",
      insurancePlan: "Group Life + Work Injury · AIA #GL-9043",
      medicalPlan: "Outpatient Tier B",
      appraisalSummary:
        "Strong edit turnaround and a reliable pickup log. 2026 review: raised sample-loss issues with the warehouse; next goal is a shot-list template per campaign.",
      aiRoleNote:
        "Reference only — the quality gate on every piece of content. Pair with a second editor during peak launches.",
    },
    createdAt: "2026-09-01T09:00:00.000Z",
    updatedAt: "2026-09-01T09:00:00.000Z",
  },
];