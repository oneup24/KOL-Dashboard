import type { SalesCampaign } from "@/types";

/**
 * Sample sales campaigns — the product side of the business.
 *
 * One campaign per product push, each holding the pool of CRM clients it is
 * being pitched at. The pool entries reference the real client ids from
 * `seedEntities`, so a client pulled into a pool and the same client in the
 * CRM are one record, not two copies.
 *
 * Replaced the moment the workspace has its own data.
 */
export const seedSalesCampaigns: SalesCampaign[] = [
  {
    id: "SALES-20261103-K4P9",
    name: "Q1 2027 Smart Packaging Push",
    productFocus: "Kraft smart packaging and branded mailer boxes for retail SKUs",
    pitchDeckUrl: "https://drive.google.com/file/d/1Q1-2027-SmartPackaging-Deck/view",
    owner: "Chloe Ng",
    status: "Active",
    pool: [
      {
        clientEntityId: "ENT-CLI-001",
        clientName: "Lam & Co. Trading Ltd",
        stage: "Pitch Sent",
        addedAt: "2026-11-05T09:20:00.000Z",
      },
      {
        clientEntityId: "ENT-CLI-002",
        clientName: "Nimbus Beauty Group",
        stage: "Quoted",
        addedAt: "2026-11-06T14:10:00.000Z",
        quotedAmountHkd: 68000,
      },
    ],
    createdAt: "2026-11-03T09:00:00.000Z",
    updatedAt: "2026-11-06T14:10:00.000Z",
  },
  {
    id: "SALES-20261120-H7X2",
    name: "Holiday Gifting 2026 — Corporate Bulk",
    productFocus: "Corporate bulk gift hampers and branded festive sets for SMEs",
    owner: "Marco Leung",
    status: "Planning",
    pool: [
      {
        clientEntityId: "ENT-CLI-001",
        clientName: "Lam & Co. Trading Ltd",
        stage: "Target",
        addedAt: "2026-11-21T10:05:00.000Z",
      },
      {
        clientEntityId: "ENT-CLI-002",
        clientName: "Nimbus Beauty Group",
        stage: "Interested",
        addedAt: "2026-11-24T11:45:00.000Z",
      },
    ],
    createdAt: "2026-11-20T09:30:00.000Z",
    updatedAt: "2026-11-24T11:45:00.000Z",
  },
];
