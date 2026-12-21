
import type { CommerceLineItem, CommerceOrder, CommerceProduct } from "@/types";

/**
 * The commerce arithmetic.
 *
 * Pure functions over plain values: stock levels, order totals and the
 * invoice an order turns into. Kept out of the context so the numbers can be
 * reasoned about — and checked — without mounting React.
 */

export interface Warehouse {
  id: string;
  name: string;
}

/**
 * The warehouses this business runs.
 *
 * A fixed, short list held in code rather than a table: it is a property of
 * how LegionOne operates, not of any one workspace's data, and every stock
 * lookup needs it without a round trip.
 */
export const WAREHOUSES: Warehouse[] = [
  { id: "HK-KwaiChung", name: "Kwai Chung" },
  { id: "HK-TsimShaTsui", name: "Tsim Sha Tsui" },
];

/** The display name of a warehouse id, falling back to the raw id. */
export const warehouseName = (id: string): string =>
  WAREHOUSES.find((warehouse) => warehouse.id === id)?.name ?? id;

/** Stock of one product in one warehouse. Never negative, never fractional. */
export const stockIn = (product: CommerceProduct, warehouseId: string): number => {
  const raw = product.stockByWarehouse[warehouseId];
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.floor(raw));
};

/** Stock of one product across every warehouse. */
export const totalStock = (product: CommerceProduct): number =>
  Object.values(product.stockByWarehouse).reduce(
    (sum, value) => sum + (typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0),
    0,
  );

/**
 * True when the product needs reordering.
 *
 * Measured on TOTAL stock against the threshold, because the business buys
 * centrally — a SKU holding 3 in one shop and 4 in another is nearly out
 * even though neither location looks empty on its own.
 */
export const isLowStock = (product: CommerceProduct): boolean =>
  product.status === "active" && totalStock(product) <= product.reorderThreshold;

export interface OrderTotals {
  totalHkd: number;
  costHkd: number;
  /** Gross margin as a percentage, one decimal place. 0 when the total is 0. */
  marginPct: number;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Line-item totals for an order, in HKD. */
export const computeOrderTotals = (items: CommerceLineItem[]): OrderTotals => {
  let totalHkd = 0;
  let costHkd = 0;

  for (const item of items) {
    const quantity =
      typeof item.quantity === "number" && Number.isFinite(item.quantity)
        ? Math.max(0, item.quantity)
        : 0;
    totalHkd += quantity * item.unitPriceHkd;
    costHkd += quantity * item.unitCostHkd;
  }

  return {
    totalHkd: round2(totalHkd),
    costHkd: round2(costHkd),
    marginPct: totalHkd > 0 ? Math.round(((totalHkd - costHkd) / totalHkd) * 1000) / 10 : 0,
  };
};

export interface StockShortage {
  sku: string;
  name: string;
  required: number;
  available: number;
}

export type StockCheck = { ok: true } | { ok: false; shortages: StockShortage[] };

/**
 * True for imported / service lines that carry no warehouse stock.
 *
 * Document Inbox imports use "IMPORTED" and optional service catalogue rows
 * use the "SVC-" prefix — neither exists in physical inventory, so confirming
 * or reverting them must not block on or mutate warehouse stock counts.
 */
export const isNonInventorySku = (sku: string): boolean => {
  const normalized = sku.trim().toUpperCase();
  return normalized === "IMPORTED" || normalized.startsWith("SVC-");
};

/** True when at least one line item draws from physical warehouse inventory. */
export const orderHasInventoryItems = (items: CommerceLineItem[]): boolean =>
  items.some((item) => !isNonInventorySku(item.sku));

/**
 * Checks whether the warehouse can cover every line of an order.
 *
 * Quantities are summed per SKU first, then compared to the stock on hand in
 * that single warehouse. Non-inventory / service lines are skipped. The
 * shortage list lets the UI say exactly what is missing so the operator can
 * restock or shrink the order instead of silently driving stock negative.
 */
export const canDeductStock = (
  products: CommerceProduct[],
  warehouseId: string,
  items: CommerceLineItem[],
): StockCheck => {
  /*
   * Quantities are summed per SKU first.
   *
   * Two lines of 15 against 20 on hand each pass on their own but need 30
   * together, so a per-line check would confirm an order the warehouse
   * cannot fill. This is the same aggregation applyStockDeduction uses.
   */
  const requiredBySku = new Map<string, { required: number; name: string }>();
  for (const item of items) {
    if (isNonInventorySku(item.sku)) continue;
    const quantity = Math.max(0, item.quantity);
    const current = requiredBySku.get(item.sku);
    if (current) {
      current.required += quantity;
    } else {
      requiredBySku.set(item.sku, { required: quantity, name: item.name });
    }
  }

  const shortages: StockShortage[] = [];
  for (const [sku, line] of requiredBySku) {
    const product = products.find((candidate) => candidate.sku === sku);
    const available = product ? stockIn(product, warehouseId) : 0;
    if (line.required > available) {
      shortages.push({ sku, name: line.name, required: line.required, available });
    }
  }

  return shortages.length === 0 ? { ok: true } : { ok: false, shortages };
};

/**
 * The products with this order's stock taken out.
 *
 * Immutable: a new array of new product objects, so React sees the change and
 * a failed save can never leave the previous array half-mutated. Quantities
 * for the same SKU on several lines are summed first.
 */
export const applyStockDeduction = (
  products: CommerceProduct[],
  warehouseId: string,
  items: CommerceLineItem[],
): CommerceProduct[] => {
  const requiredBySku = new Map<string, number>();
  for (const item of items) {
    if (isNonInventorySku(item.sku)) continue;
    const quantity = Math.max(0, item.quantity);
    requiredBySku.set(item.sku, (requiredBySku.get(item.sku) ?? 0) + quantity);
  }

  const now = new Date().toISOString();

  return products.map((product) => {
    const required = requiredBySku.get(product.sku);
    if (!required) return product;
    const current = stockIn(product, warehouseId);
    return {
      ...product,
      stockByWarehouse: {
        ...product.stockByWarehouse,
        [warehouseId]: Math.max(0, current - required),
      },
      updatedAt: now,
    };
  });
};

/**
 * The stock an order took, put back.
 *
 * The exact inverse of `applyStockDeduction`: quantities for the same SKU
 * are summed first, then added back to the warehouse the order drew from.
 * This is what makes "Revert to Draft" honest — undoing a confirmation puts
 * the units back rather than quietly losing them.
 *
 * Immutable, like every other rule here.
 */
export const restoreStockDeduction = (
  products: CommerceProduct[],
  warehouseId: string,
  items: CommerceLineItem[],
): CommerceProduct[] => {
  const requiredBySku = new Map<string, number>();
  for (const item of items) {
    if (isNonInventorySku(item.sku)) continue;
    const quantity = Math.max(0, item.quantity);
    requiredBySku.set(item.sku, (requiredBySku.get(item.sku) ?? 0) + quantity);
  }

  const now = new Date().toISOString();

  return products.map((product) => {
    const required = requiredBySku.get(product.sku);
    if (!required) return product;
    const current = stockIn(product, warehouseId);
    return {
      ...product,
      stockByWarehouse: {
        ...product.stockByWarehouse,
        [warehouseId]: current + required,
      },
      updatedAt: now,
    };
  });
};

/**
 * The settlement a confirmed order turns into.
 *
 * Structurally identical to `NewSettlementInput` — declared here rather than
 * imported so this module stays free of React and of the context layer.
 */
export interface ClientInvoiceDraft {
  category: "client_invoice";
  entityType: "client";
  entityId: string;
  entityName: string;
  description: string;
  amountHkd: number;
  referenceId: string;
  dueDate?: string;
  notes?: string;
}

/** Invoices are due 30 days after they are raised. */
const INVOICE_TERM_DAYS = 30;

const isoDateAfterDays = (days: number): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** Maps a confirmed order onto a client invoice for the settlements ledger. */
export const buildClientInvoiceFromOrder = (order: CommerceOrder): ClientInvoiceDraft => {
  const units = order.lineItems.reduce((sum, item) => sum + Math.max(0, item.quantity), 0);
  return {
    category: "client_invoice",
    entityType: "client",
    entityId: order.clientEntityId,
    entityName: order.clientName,
    description: `${order.id} — ${order.lineItems.length} line${
      order.lineItems.length === 1 ? "" : "s"
    }, ${units} unit${units === 1 ? "" : "s"}`,
    amountHkd: order.totalHkd,
    referenceId: order.id,
    dueDate: isoDateAfterDays(INVOICE_TERM_DAYS),
    notes: order.notes,
  };
};
