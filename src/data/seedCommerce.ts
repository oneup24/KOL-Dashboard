
import type { CommerceOrder, CommerceProduct } from "@/types";

/**
 * Demo commerce records.
 *
 * Two SKUs are healthy and one is deliberately below its reorder threshold,
 * so the low-stock view and the reorder draft have something real to show on
 * a fresh install. Everything here is replaced the moment the workspace has
 * its own data.
 */

const T0 = "2026-12-05T09:00:00.000Z";
const T1 = "2026-12-09T11:30:00.000Z";

export const seedCommerceProducts: CommerceProduct[] = [
  {
    id: "PRD-A102",
    sku: "SKU-A102",
    name: "AGS Pro Backpack — Sand",
    unitPriceHkd: 1299,
    unitCostHkd: 620,
    stockByWarehouse: { "HK-KwaiChung": 42, "HK-TsimShaTsui": 18 },
    reorderThreshold: 20,
    status: "active",
    createdAt: T0,
    updatedAt: T0,
  },
  {
    id: "PRD-B205",
    sku: "SKU-B205",
    name: "AGS Pro Backpack — Black",
    unitPriceHkd: 1299,
    unitCostHkd: 640,
    stockByWarehouse: { "HK-KwaiChung": 26, "HK-TsimShaTsui": 12 },
    reorderThreshold: 20,
    status: "active",
    createdAt: T0,
    updatedAt: T0,
  },
  {
    // 8 units across both shops against a threshold of 12 — low stock.
    id: "PRD-C310",
    sku: "SKU-C310",
    name: "Everyday Sling — Graphite",
    unitPriceHkd: 499,
    unitCostHkd: 210,
    stockByWarehouse: { "HK-KwaiChung": 6, "HK-TsimShaTsui": 2 },
    reorderThreshold: 12,
    status: "active",
    createdAt: T0,
    updatedAt: T1,
  },
  {
    id: "PRD-D415",
    sku: "SKU-D415",
    name: "Travel Packing Cube Set",
    unitPriceHkd: 259,
    unitCostHkd: 96,
    stockByWarehouse: { "HK-KwaiChung": 88, "HK-TsimShaTsui": 40 },
    reorderThreshold: 15,
    status: "active",
    createdAt: T0,
    updatedAt: T0,
  },
];

export const seedCommerceOrders: CommerceOrder[] = [
  {
    id: "QTN-20261205-Q1A2",
    orderType: "quotation",
    status: "draft",
    clientEntityId: "ENT-CLI-001",
    clientName: "Lam & Co. Trading Ltd",
    warehouseId: "HK-KwaiChung",
    lineItems: [
      {
        sku: "SKU-A102",
        name: "AGS Pro Backpack — Sand",
        quantity: 5,
        unitPriceHkd: 1299,
        unitCostHkd: 620,
      },
    ],
    totalHkd: 6495,
    costHkd: 3100,
    stockDeducted: false,
    notes: "Christmas corporate gifting.",
    createdAt: T0,
    updatedAt: T0,
  },
  {
    id: "QTN-20261208-Q3B4",
    orderType: "quotation",
    status: "sent",
    clientEntityId: "ENT-CLI-002",
    clientName: "Nimbus Beauty Group",
    warehouseId: "HK-TsimShaTsui",
    lineItems: [
      {
        sku: "SKU-B205",
        name: "AGS Pro Backpack — Black",
        quantity: 3,
        unitPriceHkd: 1299,
        unitCostHkd: 640,
      },
    ],
    totalHkd: 3897,
    costHkd: 1920,
    stockDeducted: false,
    createdAt: T1,
    updatedAt: T1,
  },
  {
    id: "SO-20261209-S5C6",
    orderType: "sales_order",
    status: "confirmed",
    clientEntityId: "ENT-CLI-001",
    clientName: "Lam & Co. Trading Ltd",
    warehouseId: "HK-KwaiChung",
    lineItems: [
      {
        sku: "SKU-C310",
        name: "Everyday Sling — Graphite",
        quantity: 4,
        unitPriceHkd: 499,
        unitCostHkd: 210,
      },
    ],
    totalHkd: 1996,
    costHkd: 840,
    stockDeducted: true,
    createdAt: T1,
    updatedAt: T1,
  },
];
