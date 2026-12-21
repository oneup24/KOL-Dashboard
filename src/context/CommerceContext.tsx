
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useSettlements } from "@/context/SettlementsContext";
import { seedCommerceOrders, seedCommerceProducts } from "@/data/seedCommerce";
import { isSupabaseConfigured } from "@/lib/supabase";
import { createWorkspaceRepo } from "@/services/supabaseRepo";
import { reportSyncIssue, useActiveWorkspaceId } from "@/lib/workspaceStore";
import {
  WAREHOUSES,
  applyStockDeduction,
  buildClientInvoiceFromOrder,
  canDeductStock,
  computeOrderTotals,
  restoreStockDeduction,
  type StockCheck,
  type Warehouse,
} from "@/utils/commerceRules";
import type {
  CommerceLineItem,
  CommerceOrder,
  CommerceOrderType,
  CommerceProduct,
  SettlementRecord,
  SettlementStatus,
} from "@/types";

const PRODUCTS_KEY = "legionone_commerce_products_v1";
const ORDERS_KEY = "legionone_commerce_orders_v1";

export interface NewCommerceOrderInput {
  orderType: CommerceOrderType;
  clientEntityId: string;
  clientName: string;
  warehouseId: string;
  /** SKU + quantity. Price and cost are snapshotted from the product now. */
  lines: { sku: string; quantity: number }[];
  /** Document reference, e.g. QM25-017. */
  referenceNo?: string;
  /** Issue date, YYYY-MM-DD. */
  issueDate?: string;
  notes?: string;
}

export interface NewCommerceProductInput {
  sku: string;
  name: string;
  unitPriceHkd: number;
  unitCostHkd: number;
  stockByWarehouse: Record<string, number>;
  reorderThreshold: number;
}

/** One ad-hoc line from a document confirmed in the Document Staging Inbox. */
export interface ImportedQuotationLine {
  sku?: string;
  label?: string;
  name: string;
  quantity: number;
  unitPriceHkd: number;
}

export interface ImportedQuotationInput {
  clientEntityId: string;
  clientName: string;
  warehouseId?: string;
  referenceNo?: string;
  issueDate?: string;
  lines: ImportedQuotationLine[];
  /** The founder-verified total; falls back to qty x unit price when omitted. */
  totalHkd?: number;
  notes?: string;
}

interface CommerceContextValue {
  products: CommerceProduct[];
  orders: CommerceOrder[];
  warehouses: Warehouse[];
  createOrder: (input: NewCommerceOrderInput) => CommerceOrder;
  /** Confirms a sales order, deducting stock exactly once. */
  confirmSalesOrder: (orderId: string) => StockCheck;
  /** Turns a quotation into a confirmed sales order (same deduction guard). */
  convertQuotationToOrder: (orderId: string) => StockCheck;
  /**
   * Raises a client invoice for a confirmed order and locks it in one move,
   * then links the order to it. Returns the settlement, or null when the
   * order is unknown or already invoiced.
   */
  issueLockedInvoiceFromOrder: (orderId: string) => SettlementRecord | null;
  /**
   * Puts a confirmed order back to draft, restoring the stock it took.
   *
   * Refused once the invoice has been pushed to Xero — at that point the
   * money has moved and the only way back is a credit note.
   */
  revertOrderToDraft: (orderId: string) => { ok: true } | { ok: false; reason: string };
  /**
   * Raises a credit note against an order whose invoice has been pushed to
   * Xero or paid. Returns the counter-entry, or null when it is not allowed.
   */
  issueCreditNoteForOrder: (orderId: string) => SettlementRecord | null;
  adjustStock: (sku: string, warehouseId: string, delta: number) => void;
  addProduct: (input: NewCommerceProductInput) => CommerceProduct;
  /** Updates an existing product in place, keeping its id, SKU and creation time. */
  updateProduct: (sku: string, partial: Partial<CommerceProduct>) => void;
  /**
   * Imports a verified quotation from the Document Staging Inbox.
   *
   * Ad-hoc service lines are preserved without requiring a catalogue SKU,
   * no stock is deducted and no AR settlement is created.
   */
  createImportedQuotation: (input: ImportedQuotationInput) => CommerceOrder;
  /** Toggles the founder's 已核對 tick-box on an order. */
  toggleOrderVerified: (id: string, verified: boolean) => void;
  getOrderById: (id: string) => CommerceOrder | undefined;
  /**
   * The status of the settlement behind an order, or null when there is none.
   *
   * The order book and the ledger are two views of one thing, so the UI has
   * to know which side of the Xero boundary an order sits on before it
   * offers a way back.
   */
  getOrderSettlementStatus: (orderId: string) => SettlementStatus | null;
}

const CommerceContext = createContext<CommerceContextValue | null>(null);

const loadStored = <T,>(key: string, fallback: T[], isValid: (item: unknown) => boolean): T[] => {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;
    const valid = parsed.filter(isValid);
    return valid.length > 0 ? (valid as T[]) : fallback;
  } catch {
    return fallback;
  }
};

const isProduct = (item: unknown): boolean =>
  typeof item === "object" &&
  item !== null &&
  typeof (item as CommerceProduct).sku === "string" &&
  typeof (item as CommerceProduct).name === "string";

const isOrder = (item: unknown): boolean =>
  typeof item === "object" &&
  item !== null &&
  typeof (item as CommerceOrder).id === "string" &&
  Array.isArray((item as CommerceOrder).lineItems);

/** QTN-YYYYMMDD-XXXX for a quotation, SO-YYYYMMDD-XXXX for a sales order. */
const nextOrderId = (type: CommerceOrderType): string => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${type === "quotation" ? "QTN" : "SO"}-${stamp}-${rand}`;
};

const toPositiveInt = (value: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;

export const CommerceProvider = ({ children }: { children: ReactNode }) => {
  const [products, setProducts] = useState<CommerceProduct[]>(
    isSupabaseConfigured ? [] : () => loadStored(PRODUCTS_KEY, seedCommerceProducts, isProduct),
  );
  const [orders, setOrders] = useState<CommerceOrder[]>(
    isSupabaseConfigured ? [] : () => loadStored(ORDERS_KEY, seedCommerceOrders, isOrder),
  );

  const {
    createLockedSettlement,
    createCreditNoteFromSettlement,
    revertSettlementDraftBeforeXero,
    settlements,
  } = useSettlements();
  const activeWorkspaceId = useActiveWorkspaceId();
  const repo = useMemo(
    () =>
      isSupabaseConfigured && activeWorkspaceId
        ? createWorkspaceRepo(activeWorkspaceId)
        : null,
    [activeWorkspaceId],
  );

  const scopeIssue = (err: unknown, fallback: string) =>
    reportSyncIssue("commerce", err instanceof Error ? err.message : fallback);

  // The database is the system of record in multi-tenant mode, so nothing
  // tenant-shaped is written to this browser's storage.
  useEffect(() => {
    if (isSupabaseConfigured) return;
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(PRODUCTS_KEY, JSON.stringify(products));
    } catch {
      /* storage full or blocked — the session still works in memory */
    }
  }, [products]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(ORDERS_KEY, JSON.stringify(orders));
    } catch {
      /* storage full or blocked — the session still works in memory */
    }
  }, [orders]);

  // Hydrate from the workspace database.
  useEffect(() => {
    if (!repo) {
      if (isSupabaseConfigured) {
        setProducts([]);
        setOrders([]);
      }
      return;
    }
    let cancelled = false;
    void Promise.all([repo.loadCommerceProducts(), repo.loadCommerceOrders()])
      .then(([nextProducts, nextOrders]) => {
        if (cancelled) return;
        setProducts(nextProducts);
        setOrders(nextOrders);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        scopeIssue(err, "Could not load the commerce records.");
      });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  const persistOrders = useCallback(
    (next: CommerceOrder[]) => {
      if (!repo) return;
      for (const order of next) {
        void repo.saveCommerceOrder(order).catch((err: unknown) => {
          scopeIssue(err, "Could not save the order.");
        });
      }
    },
    [repo],
  );

  /** Saves only the products whose reference actually changed. */
  const persistProducts = useCallback(
    (next: CommerceProduct[], previous: CommerceProduct[]) => {
      if (!repo) return;
      const before = new Map(previous.map((product) => [product.sku, product]));
      for (const product of next) {
        if (before.get(product.sku) === product) continue;
        void repo.saveCommerceProduct(product).catch((err: unknown) => {
          scopeIssue(err, "Could not save the product.");
        });
      }
    },
    [repo],
  );

  const createOrder = useCallback(
    (input: NewCommerceOrderInput): CommerceOrder => {
      const lineItems: CommerceLineItem[] = [];
      for (const line of input.lines) {
        const product = products.find((candidate) => candidate.sku === line.sku);
        const quantity = toPositiveInt(line.quantity);
        if (!product || quantity <= 0) continue;
        // The price and cost are copied now: a later price change must not
        // rewrite an order that has already been sent.
        lineItems.push({
          sku: product.sku,
          name: product.name,
          quantity,
          unitPriceHkd: product.unitPriceHkd,
          unitCostHkd: product.unitCostHkd,
        });
      }

      const totals = computeOrderTotals(lineItems);
      const now = new Date().toISOString();
      const created: CommerceOrder = {
        id: nextOrderId(input.orderType),
        orderType: input.orderType,
        status: "draft",
        clientEntityId: input.clientEntityId,
        clientName: input.clientName,
        warehouseId: input.warehouseId,
        lineItems,
        totalHkd: totals.totalHkd,
        costHkd: totals.costHkd,
        stockDeducted: false,
        notes: input.notes?.trim() || undefined,
        referenceNo: input.referenceNo?.trim() || undefined,
        issueDate: input.issueDate?.trim() || undefined,
        createdAt: now,
        updatedAt: now,
      };

      setOrders((prev) => [created, ...prev]);
      if (repo) {
        void repo.saveCommerceOrder(created).catch((err: unknown) => {
          scopeIssue(err, "Could not save the order.");
        });
      }
      return created;
    },
    [products, repo],
  );

  const confirmSalesOrder = useCallback(
    (orderId: string): StockCheck => {
      const order = orders.find((candidate) => candidate.id === orderId);
      if (!order) return { ok: false, shortages: [] };

      // Stock is deducted at most once, whatever button was pressed how often.
      if (!order.stockDeducted) {
        const check = canDeductStock(products, order.warehouseId, order.lineItems);
        if (!check.ok) return check;
        const nextProducts = applyStockDeduction(products, order.warehouseId, order.lineItems);
        setProducts(nextProducts);
        persistProducts(nextProducts, products);
      }

      const updated: CommerceOrder = {
        ...order,
        orderType: "sales_order",
        status: order.status === "invoiced" ? "invoiced" : "confirmed",
        stockDeducted: true,
        updatedAt: new Date().toISOString(),
      };
      setOrders((prev) => prev.map((candidate) => (candidate.id === orderId ? updated : candidate)));
      persistOrders([updated]);
      return { ok: true };
    },
    [orders, products, persistProducts, persistOrders],
  );

  const convertQuotationToOrder = useCallback(
    (orderId: string): StockCheck => confirmSalesOrder(orderId),
    [confirmSalesOrder],
  );

  const issueLockedInvoiceFromOrder = useCallback(
    (orderId: string): SettlementRecord | null => {
      const order = orders.find((candidate) => candidate.id === orderId);
      if (!order || order.settlementId) return null;

      /*
       * One way only: the invoice is raised, approved and locked in a single
       * move, so the settlement cannot sit in draft and drift from the order.
       * The ledger owns the money from here.
       */
      const created = createLockedSettlement(buildClientInvoiceFromOrder(order));

      const updated: CommerceOrder = {
        ...order,
        status: "invoiced",
        settlementId: created.id,
        updatedAt: new Date().toISOString(),
      };
      setOrders((prev) => prev.map((candidate) => (candidate.id === orderId ? updated : candidate)));
      persistOrders([updated]);
      return created;
    },
    [orders, createLockedSettlement, persistOrders],
  );

  /**
   * Puts a confirmed order back to draft and gives the stock back.
   *
   * The one-way rules are enforced here, not in the UI: once the invoice
   * has been pushed to Xero the money has moved, and undoing the order
   * would leave the ledger describing something that no longer happened.
   */
  const revertOrderToDraft = useCallback(
    (orderId: string): { ok: true } | { ok: false; reason: string } => {
      const order = orders.find((candidate) => candidate.id === orderId);
      if (!order) return { ok: false, reason: "That order no longer exists." };

      // The invoice decides whether this is still reversible.
      const linked = order.settlementId
        ? settlements.find((record) => record.id === order.settlementId)
        : undefined;
      if (linked && (linked.status === "synced_to_xero" || linked.status === "paid")) {
        return {
          ok: false,
          reason: "Already synced to Xero — issue a Credit Note instead.",
        };
      }

      // The stock comes back first: a draft order with the stock still
      // deducted would be wrong twice over.
      if (order.stockDeducted) {
        const restored = restoreStockDeduction(products, order.warehouseId, order.lineItems);
        setProducts(restored);
        persistProducts(restored, products);
      }

      if (linked && (linked.status === "approved" || linked.status === "locked")) {
        revertSettlementDraftBeforeXero(linked.id);
      }

      const updated: CommerceOrder = {
        ...order,
        orderType: "quotation",
        status: "draft",
        stockDeducted: false,
        settlementId: undefined,
        updatedAt: new Date().toISOString(),
      };
      setOrders((prev) => prev.map((candidate) => (candidate.id === orderId ? updated : candidate)));
      persistOrders([updated]);
      return { ok: true };
    },
    [orders, products, settlements, persistProducts, persistOrders, revertSettlementDraftBeforeXero],
  );

  /**
   * Raises a credit note for an order whose invoice has already been pushed
   * to Xero or paid — the only way back once the money has moved.
   */
  const issueCreditNoteForOrder = useCallback(
    (orderId: string): SettlementRecord | null => {
      const order = orders.find((candidate) => candidate.id === orderId);
      if (!order || !order.settlementId) return null;
      const creditNote = createCreditNoteFromSettlement(order.settlementId);
      return creditNote ?? null;
    },
    [orders, createCreditNoteFromSettlement],
  );

  const adjustStock = useCallback(
    (sku: string, warehouseId: string, delta: number) => {
      const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
      if (step === 0) return;
      const now = new Date().toISOString();
      const next = products.map((product) => {
        if (product.sku !== sku) return product;
        const current = Math.max(0, Math.floor(product.stockByWarehouse[warehouseId] ?? 0));
        return {
          ...product,
          stockByWarehouse: {
            ...product.stockByWarehouse,
            [warehouseId]: Math.max(0, current + step),
          },
          updatedAt: now,
        };
      });
      setProducts(next);
      persistProducts(next, products);
    },
    [products, persistProducts],
  );

  const addProduct = useCallback(
    (input: NewCommerceProductInput): CommerceProduct => {
      const now = new Date().toISOString();
      const sku = input.sku.trim().toUpperCase();
      const created: CommerceProduct = {
        id: `PRD-${sku}`,
        sku,
        name: input.name.trim(),
        unitPriceHkd: Math.max(0, input.unitPriceHkd),
        unitCostHkd: Math.max(0, input.unitCostHkd),
        stockByWarehouse: input.stockByWarehouse,
        reorderThreshold: Math.max(0, Math.trunc(input.reorderThreshold)),
        status: "active",
        createdAt: now,
        updatedAt: now,
      };
      setProducts((prev) => [...prev, created]);
      if (repo) {
        void repo.saveCommerceProduct(created).catch((err: unknown) => {
          scopeIssue(err, "Could not save the product.");
        });
      }
      return created;
    },
    [repo],
  );

  const updateProduct = useCallback(
    (sku: string, partial: Partial<CommerceProduct>) => {
      const key = sku.trim().toUpperCase();
      const now = new Date().toISOString();
      if (repo) {
        const current = products.find((product) => product.sku === key);
        if (current) {
          const merged: CommerceProduct = {
            ...current,
            ...partial,
            id: current.id,
            sku: current.sku,
            createdAt: current.createdAt,
            updatedAt: now,
          };
          void repo.saveCommerceProduct(merged).catch((err: unknown) => {
            scopeIssue(err, "Could not save the product.");
          });
        }
      }
      setProducts((prev) =>
        prev.map((product) =>
          product.sku === key
            ? {
                ...product,
                ...partial,
                id: product.id,
                sku: product.sku,
                createdAt: product.createdAt,
                updatedAt: now,
              }
            : product,
        ),
      );
    },
    [products, repo],
  );

  const createImportedQuotation = useCallback(
    (input: ImportedQuotationInput): CommerceOrder => {
      const lines: CommerceLineItem[] = [];
      for (const line of input.lines) {
        const name = line.name.trim();
        const quantity =
          Number.isFinite(line.quantity) && line.quantity > 0
            ? Math.round(line.quantity * 100) / 100
            : 0;
        const unitPriceHkd =
          Number.isFinite(line.unitPriceHkd) && line.unitPriceHkd >= 0
            ? Math.round(line.unitPriceHkd * 100) / 100
            : 0;
        if (!name || quantity <= 0) continue;
        lines.push({
          sku: (line.sku ?? "").trim().toUpperCase() || "IMPORTED",
          label: line.label?.trim() || undefined,
          name,
          quantity,
          unitPriceHkd,
          unitCostHkd: 0,
        });
      }
      const lineTotal = lines.reduce(
        (sum, line) => sum + line.quantity * line.unitPriceHkd,
        0,
      );
      const totalHkd =
        input.totalHkd !== undefined &&
        Number.isFinite(input.totalHkd) &&
        input.totalHkd >= 0
          ? Math.round(input.totalHkd * 100) / 100
          : Math.round(lineTotal * 100) / 100;
      const now = new Date().toISOString();
      const created: CommerceOrder = {
        id: nextOrderId("quotation"),
        orderType: "quotation",
        status: "sent",
        clientEntityId: input.clientEntityId,
        clientName: input.clientName.trim(),
        warehouseId: input.warehouseId || WAREHOUSES[0].id,
        lineItems: lines,
        totalHkd,
        costHkd: 0,
        stockDeducted: false,
        notes: input.notes?.trim() || undefined,
        referenceNo: input.referenceNo?.trim() || undefined,
        issueDate: input.issueDate?.trim() || undefined,
        verified: true,
        importedFromInbox: true,
        createdAt: now,
        updatedAt: now,
      };
      setOrders((prev) => [created, ...prev]);
      if (repo) {
        void repo.saveCommerceOrder(created).catch((err: unknown) => {
          scopeIssue(err, "Could not save the imported quotation.");
        });
      }
      return created;
    },
    [repo],
  );

  const toggleOrderVerified = useCallback(
    (id: string, verified: boolean) => {
      const order = orders.find((candidate) => candidate.id === id);
      if (!order) return;
      const updated: CommerceOrder = {
        ...order,
        verified,
        updatedAt: new Date().toISOString(),
      };
      setOrders((prev) => prev.map((candidate) => (candidate.id === id ? updated : candidate)));
      persistOrders([updated]);
    },
    [orders, persistOrders],
  );

  const getOrderById = useCallback(
    (id: string): CommerceOrder | undefined => orders.find((order) => order.id === id),
    [orders],
  );

  /**
   * The status of the settlement behind an order, or null when there is none.
   */
  const getOrderSettlementStatus = useCallback(
    (orderId: string): SettlementStatus | null => {
      const order = orders.find((candidate) => candidate.id === orderId);
      if (!order || !order.settlementId) return null;
      const linked = settlements.find((record) => record.id === order.settlementId);
      return linked ? linked.status : null;
    },
    [orders, settlements],
  );

  const value = useMemo(
    () => ({
      products,
      orders,
      warehouses: WAREHOUSES,
      createOrder,
      confirmSalesOrder,
      convertQuotationToOrder,
      issueLockedInvoiceFromOrder,
      revertOrderToDraft,
      issueCreditNoteForOrder,
      adjustStock,
      addProduct,
      updateProduct,
      createImportedQuotation,
      toggleOrderVerified,
      getOrderById,
      getOrderSettlementStatus,
    }),
    [
      products,
      orders,
      createOrder,
      confirmSalesOrder,
      convertQuotationToOrder,
      issueLockedInvoiceFromOrder,
      revertOrderToDraft,
      issueCreditNoteForOrder,
      adjustStock,
      addProduct,
      updateProduct,
      createImportedQuotation,
      toggleOrderVerified,
      getOrderById,
      getOrderSettlementStatus,
    ],
  );

  return <CommerceContext.Provider value={value}>{children}</CommerceContext.Provider>;
};

export const useCommerce = (): CommerceContextValue => {
  const ctx = useContext(CommerceContext);
  if (!ctx) {
    throw new Error("useCommerce must be used within a CommerceProvider");
  }
  return ctx;
};
