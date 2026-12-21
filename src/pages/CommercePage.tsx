import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Eye,
  FileUp,
  Minus,
  Package,
  Plus,
  Receipt,
  RotateCcw,
  Settings2,
} from "lucide-react";
import { Link } from "react-router-dom";
import CommerceStatusBadge, { StockBadge } from "@/components/commerce/CommerceStatusBadge";
import ConfirmConsequenceDialog from "@/components/commerce/ConfirmConsequenceDialog";
import NewQuotationDialog from "@/components/commerce/NewQuotationDialog";
import OrderPreviewModal from "@/components/commerce/OrderPreviewModal";
import DropInOnboardingDialog from "@/components/shared/DropInOnboardingDialog";
import EmptyState from "@/components/shared/EmptyState";
import PageHeader from "@/components/shared/PageHeader";
import SectionCard from "@/components/shared/SectionCard";
import StatCard from "@/components/shared/StatCard";
import { useCommerce } from "@/context/CommerceContext";
import {
  isLowStock,
  orderHasInventoryItems,
  stockIn,
  totalStock,
  warehouseName,
} from "@/utils/commerceRules";
import { formatHkd } from "@/utils/format";
import type { CommerceOrder, CommerceOrderStatus, KpiStat } from "@/types";

type Tab = "orders" | "inventory";

const statusFilters: ("all" | CommerceOrderStatus)[] = [
  "all",
  "draft",
  "sent",
  "confirmed",
  "invoiced",
  "cancelled",
];

const statusFilterLabels: Record<"all" | CommerceOrderStatus, string> = {
  all: "All",
  draft: "Draft",
  sent: "Sent",
  confirmed: "Confirmed",
  fulfilled: "Fulfilled",
  invoiced: "Invoiced",
  cancelled: "Cancelled",
};

/** Gross margin of a stored order, one decimal place. */
const orderMargin = (order: CommerceOrder): number =>
  order.totalHkd > 0
    ? Math.round(((order.totalHkd - order.costHkd) / order.totalHkd) * 1000) / 10
    : 0;

const orderUnits = (order: CommerceOrder): number =>
  order.lineItems.reduce((sum, item) => sum + item.quantity, 0);

/**
 * The commerce pillar.
 *
 * Two halves of one flow: the order book (quotations that become sales orders
 * that become invoices) and the stock that has to be there to fulfil them.
 * Stock moves in exactly one place — confirming a sales order — so the totals
 * here and the stock levels can never disagree about what has been sold.
 */
const CommercePage = () => {
  const {
    products,
    orders,
    warehouses,
    confirmSalesOrder,
    issueLockedInvoiceFromOrder,
    revertOrderToDraft,
    issueCreditNoteForOrder,
    adjustStock,
    getOrderById,
    getOrderSettlementStatus,
  } = useCommerce();

  const [tab, setTab] = useState<Tab>("orders");
  const [statusFilter, setStatusFilter] = useState<"all" | CommerceOrderStatus>("all");
  const [search, setSearch] = useState<string>("");
  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [dropInOpen, setDropInOpen] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewOrderId, setPreviewOrderId] = useState<string | null>(null);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    orderId: string;
    action: "confirm_sales_order" | "issue_locked_invoice";
  } | null>(null);
  const [restockWarehouse, setRestockWarehouse] = useState<string>(warehouses[0]?.id ?? "");

  const openQuotations = useMemo(
    () => orders.filter((order) => order.status === "draft" || order.status === "sent"),
    [orders],
  );

  const confirmedOrders = useMemo(
    () =>
      orders.filter(
        (order) =>
          order.orderType === "sales_order" &&
          (order.status === "confirmed" || order.status === "fulfilled"),
      ),
    [orders],
  );

  const lowStock = useMemo(() => products.filter(isLowStock), [products]);

  const invoicedOrders = useMemo(
    () => orders.filter((order) => order.status === "invoiced"),
    [orders],
  );

  const invoicedValue = useMemo(
    () => invoicedOrders.reduce((sum, order) => sum + order.totalHkd, 0),
    [invoicedOrders],
  );

  const kpis = useMemo<KpiStat[]>(
    () => [
      {
        title: "Active Quotations",
        value: String(openQuotations.length),
        change: String(orders.length) + " total",
        isPositive: true,
        icon: ClipboardList,
        color: "text-blue-500",
        bg: "bg-blue-100",
      },
      {
        title: "Confirmed Orders",
        value: String(confirmedOrders.length),
        change: String(invoicedOrders.length) + " invoiced",
        isPositive: true,
        icon: CheckCircle2,
        color: "text-emerald-500",
        bg: "bg-emerald-100",
      },
      {
        title: "Low-Stock SKUs",
        value: String(lowStock.length),
        change: lowStock.length > 0 ? "Restock" : "Healthy",
        isPositive: lowStock.length === 0,
        icon: AlertTriangle,
        color: lowStock.length > 0 ? "text-rose-500" : "text-amber-500",
        bg: lowStock.length > 0 ? "bg-rose-100" : "bg-amber-100",
      },
      {
        title: "Invoiced Value",
        value: formatHkd(invoicedValue),
        change: String(invoicedOrders.length) + " raised",
        isPositive: true,
        icon: Receipt,
        color: "text-indigo-500",
        bg: "bg-indigo-100",
      },
    ],
    [openQuotations.length, confirmedOrders.length, orders.length, lowStock.length, invoicedOrders.length, invoicedValue],
  );

  const previewOrder = previewOrderId ? getOrderById(previewOrderId) : undefined;
  const pendingOrder = pendingAction ? getOrderById(pendingAction.orderId) : undefined;

  /**
   * True once the order's invoice has crossed the Xero boundary.
   *
   * Past that line the order can no longer be reverted — the money has
   * moved — so the only way back is a credit note.
   */
  const isAtXeroBoundary = (orderId: string): boolean => {
    const status = getOrderSettlementStatus(orderId);
    return status === "synced_to_xero" || status === "paid";
  };

  const visibleOrders = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return orders
      .filter((order) => statusFilter === "all" || order.status === statusFilter)
      .filter((order) => {
        if (!needle) return true;
        return (
          order.id.toLowerCase().includes(needle) ||
          (order.referenceNo?.toLowerCase().includes(needle) ?? false) ||
          order.clientName.toLowerCase().includes(needle) ||
          order.lineItems.some((item) => item.sku.toLowerCase().includes(needle))
        );
      })
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }, [orders, statusFilter, search]);

  /** Runs a confirmed action — the consequence dialog has been accepted. */
  const runConfirmedAction = (orderId: string, action: "confirm_sales_order" | "issue_locked_invoice") => {
    setError(null);
    setNotice(null);
    if (action === "confirm_sales_order") {
      const targetOrder = getOrderById(orderId);
      const hasInventory = targetOrder ? orderHasInventoryItems(targetOrder.lineItems) : true;
      const result = confirmSalesOrder(orderId);
      if (!result.ok) {
        const detail = result.shortages
          .map(
            (shortage) =>
              shortage.sku +
              " needs " +
              String(shortage.required) +
              ", " +
              String(shortage.available) +
              " available",
          )
          .join("; ");
        setError(
          detail
            ? "Not enough stock to confirm this order — " + detail + "."
            : "This order cannot be confirmed.",
        );
        return;
      }
      setNotice(
        hasInventory
          ? "Sales order confirmed and stock deducted."
          : "Order confirmed (non-inventory / service — no stock deducted).",
      );
      return;
    }

    const settlement = issueLockedInvoiceFromOrder(orderId);
    if (!settlement) {
      setError("This order already has an invoice.");
      return;
    }
    setNotice("Invoice " + settlement.id + " raised, approved and locked in Settlements.");
  };

  /** Puts a confirmed order back to draft and gives the stock back. */
  const revertOrder = (orderId: string) => {
    setError(null);
    setNotice(null);
    const result = revertOrderToDraft(orderId);
    if (!result.ok) {
      setError(result.reason);
      return;
    }
    setNotice("Order reverted to draft and the stock was restored.");
  };

  /** Raises a credit note for an order whose invoice has been pushed to Xero. */
  const raiseCreditNote = (orderId: string) => {
    setError(null);
    setNotice(null);
    const creditNote = issueCreditNoteForOrder(orderId);
    if (!creditNote) {
      setError("This order's invoice has not been synced to Xero, so it can be reverted instead.");
      return;
    }
    setNotice(
      "Credit note " +
        creditNote.id +
        " drafted for approval. The original invoice was not changed.",
    );
  };

  const restock = (sku: string, delta: number) => {
    setError(null);
    setNotice(null);
    adjustStock(sku, restockWarehouse, delta);
  };

  return (
    <div>
      <PageHeader
        title="Commerce"
        description="Products, multi-warehouse stock, and the quotation-to-invoice flow."
        actions={
          <>
            <Link
              to="/settings?tab=templates"
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 w-full sm:w-auto"
            >
              <Settings2 size={16} />
              Templates
            </Link>
            <button
              type="button"
              onClick={() => setDropInOpen(true)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 w-full sm:w-auto"
            >
              <FileUp size={16} />
              Import PDF / Photo
            </button>
            <button
              type="button"
              onClick={() => setDialogOpen(true)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 w-full sm:w-auto"
            >
              <Plus size={16} />
              New Quotation
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        {kpis.map((kpi) => (
          <StatCard key={kpi.title} {...kpi} />
        ))}
      </div>

      {notice ? (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 size={18} className="mt-0.5 flex-shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      {error ? (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertTriangle size={18} className="mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="flex items-center gap-1 mb-4 bg-slate-100 rounded-lg p-1 w-full sm:w-fit">
        <button
          type="button"
          onClick={() => setTab("orders")}
          className={
            "px-4 py-1.5 text-sm font-medium rounded-md transition-colors " +
            (tab === "orders" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")
          }
        >
          Quotations &amp; Orders
        </button>
        <button
          type="button"
          onClick={() => setTab("inventory")}
          className={
            "px-4 py-1.5 text-sm font-medium rounded-md transition-colors " +
            (tab === "inventory" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")
          }
        >
          Inventory &amp; Warehouses
        </button>
      </div>

      {tab === "orders" ? (
        <SectionCard
          noPadding
          title="Order book"
          description="A quotation becomes a sales order when it is confirmed; the invoice follows from the order."
          action={
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search order, client or SKU"
                aria-label="Search orders"
                className="px-3 py-1.5 bg-slate-100 border-transparent rounded-lg text-sm focus:bg-white focus:border-slate-300 focus:ring-2 focus:ring-slate-100 outline-none w-full sm:w-56"
              />
              <select
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as "all" | CommerceOrderStatus)
                }
                aria-label="Filter by status"
                className="text-sm bg-slate-100 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-700 focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
              >
                {statusFilters.map((status) => (
                  <option key={status} value={status}>
                    {statusFilterLabels[status]}
                  </option>
                ))}
              </select>
            </div>
          }
        >
          {visibleOrders.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={Package}
                title="No orders here"
                description="Raise a quotation and it will show up in the order book."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs font-medium text-slate-500 border-b border-slate-100">
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3">Client</th>
                    <th className="px-4 py-3 whitespace-nowrap">Fulfil from</th>
                    <th className="px-4 py-3 text-right">Units</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Margin</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleOrders.map((order) => (
                    <tr key={order.id} className="border-b border-slate-50 last:border-0">
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900 whitespace-nowrap tabular-nums">
                          {order.referenceNo || order.id}
                        </p>
                        <p className="text-xs text-slate-500">
                          {order.orderType === "quotation" ? "Quotation" : "Sales order"}
                          {order.referenceNo ? " · " + order.id : ""}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{order.clientName}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {warehouseName(order.warehouseId)}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedOrderId((prev) =>
                              prev === order.id ? null : order.id,
                            )
                          }
                          aria-expanded={expandedOrderId === order.id}
                          className="inline-flex items-center gap-1 hover:text-[#0066cc]"
                        >
                          {String(order.lineItems.length)} SKU
                          {order.lineItems.length === 1 ? "" : "s"} ·{" "}
                          {String(orderUnits(order))} pcs
                          <ChevronDown
                            size={13}
                            className={
                              "transition-transform " +
                              (expandedOrderId === order.id ? "rotate-180" : "")
                            }
                          />
                        </button>
                        {expandedOrderId === order.id ? (
                          <ul className="mt-1 space-y-0.5 text-xs text-slate-500">
                            {order.lineItems.map((line) => (
                              <li key={line.sku}>
                                {line.sku} × {line.quantity}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-slate-900 tabular-nums">
                        {formatHkd(order.totalHkd)}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                        {String(orderMargin(order))}%
                      </td>
                      <td className="px-4 py-3">
                        <CommerceStatusBadge status={order.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setPreviewOrderId(order.id)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:border-slate-400"
                          >
                            <Eye size={14} />
                            Preview
                          </button>
                          {isAtXeroBoundary(order.id) ? (
                            <button
                              type="button"
                              onClick={() => raiseCreditNote(order.id)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:border-slate-400"
                            >
                              <RotateCcw size={14} />
                              Credit Note
                            </button>
                          ) : order.status === "invoiced" ? (
                            <button
                              type="button"
                              onClick={() => revertOrder(order.id)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:border-slate-400"
                            >
                              <RotateCcw size={14} />
                              Revert to Draft
                            </button>
                          ) : !orderHasInventoryItems(order.lineItems) &&
                            order.status !== "cancelled" &&
                            !order.settlementId ? (
                            <>
                              {!order.stockDeducted ? (
                                <button
                                  type="button"
                                  onClick={() => runConfirmedAction(order.id, "confirm_sales_order")}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:border-slate-400"
                                >
                                  <CheckCircle2 size={14} />
                                  Confirm Order
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => {
                                  if (!order.stockDeducted) {
                                    const check = confirmSalesOrder(order.id);
                                    if (!check.ok) {
                                      setError("Could not confirm this order.");
                                      return;
                                    }
                                  }
                                  runConfirmedAction(order.id, "issue_locked_invoice");
                                }}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#0066cc] text-white text-xs font-medium rounded-lg hover:bg-[#0052a3]"
                              >
                                <Receipt size={14} />
                                Convert to Invoice
                              </button>
                            </>
                          ) : order.stockDeducted ? (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingAction({
                                    orderId: order.id,
                                    action: "issue_locked_invoice",
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#0066cc] text-white text-xs font-medium rounded-lg hover:bg-[#0052a3]"
                              >
                                <Receipt size={14} />
                                Issue Locked Invoice
                              </button>
                              <button
                                type="button"
                                onClick={() => revertOrder(order.id)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:border-slate-400"
                              >
                                <RotateCcw size={14} />
                                Revert to Draft
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingAction({
                                  orderId: order.id,
                                  action: "confirm_sales_order",
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#0066cc] text-white text-xs font-medium rounded-lg hover:bg-[#0052a3]"
                            >
                              <CheckCircle2 size={14} />
                              Confirm SO (Deduct Stock)
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      ) : (
        <SectionCard
          noPadding
          title="Inventory"
          description="Stock is held per warehouse; the low-stock flag measures the total across both."
          action={
            <div className="flex items-center gap-2">
              <label
                htmlFor="restock-warehouse"
                className="text-xs font-medium text-slate-600"
              >
                Restock at
              </label>
              <select
                id="restock-warehouse"
                value={restockWarehouse}
                onChange={(event) => setRestockWarehouse(event.target.value)}
                className="text-sm bg-slate-100 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-700 focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
              >
                {warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>
                    {warehouse.name}
                  </option>
                ))}
              </select>
            </div>
          }
        >
          {products.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={Boxes}
                title="No SKUs yet"
                description="The catalogue is empty, so there is nothing to stock or sell."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs font-medium text-slate-500 border-b border-slate-100">
                    <th className="px-4 py-3">SKU</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3 text-right">Price</th>
                    <th className="px-4 py-3 text-right">Cost</th>
                    <th className="px-4 py-3 text-right">Margin</th>
                    {warehouses.map((warehouse) => (
                      <th key={warehouse.id} className="px-4 py-3 text-right">
                        {warehouse.name}
                      </th>
                    ))}
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Threshold</th>
                    <th className="px-4 py-3">Stock</th>
                    <th className="px-4 py-3 text-right">Restock</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((product) => {
                    const margin =
                      product.unitPriceHkd > 0
                        ? Math.round(
                            ((product.unitPriceHkd - product.unitCostHkd) /
                              product.unitPriceHkd) *
                              1000,
                          ) / 10
                        : 0;
                    return (
                      <tr key={product.sku} className="border-b border-slate-50 last:border-0">
                        <td className="px-4 py-3 font-medium text-slate-800">{product.sku}</td>
                        <td className="px-4 py-3 text-slate-700">{product.name}</td>
                        <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                          {formatHkd(product.unitPriceHkd)}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-600 tabular-nums">
                          {formatHkd(product.unitCostHkd)}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                          {String(margin)}%
                        </td>
                        {warehouses.map((warehouse) => (
                          <td
                            key={warehouse.id}
                            className="px-4 py-3 text-right text-slate-700 tabular-nums"
                          >
                            {String(stockIn(product, warehouse.id))}
                          </td>
                        ))}
                        <td className="px-4 py-3 text-right font-medium text-slate-900 tabular-nums">
                          {String(totalStock(product))}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-600 tabular-nums">
                          {String(product.reorderThreshold)}
                        </td>
                        <td className="px-4 py-3">
                          <StockBadge low={isLowStock(product)} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => restock(product.sku, -1)}
                              aria-label={"Remove one " + product.sku}
                              className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:border-slate-400"
                            >
                              <Minus size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => restock(product.sku, 10)}
                              aria-label={"Add ten " + product.sku}
                              className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:border-slate-400"
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {dialogOpen ? <NewQuotationDialog onClose={() => setDialogOpen(false)} /> : null}

      {dropInOpen ? <DropInOnboardingDialog onClose={() => setDropInOpen(false)} /> : null}

      {previewOrder ? (
        <OrderPreviewModal
          order={previewOrder}
          onClose={() => setPreviewOrderId(null)}
        />
      ) : null}

      {pendingAction && pendingOrder ? (
        <ConfirmConsequenceDialog
          order={pendingOrder}
          action={pendingAction.action}
          onConfirm={() => {
            runConfirmedAction(pendingAction.orderId, pendingAction.action);
            setPendingAction(null);
          }}
          onClose={() => setPendingAction(null)}
        />
      ) : null}
    </div>
  );
};

export default CommercePage;
