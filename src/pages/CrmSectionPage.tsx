import { useMemo } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Briefcase, Building2, Package, TrendingUp, UserCog, Wallet } from "lucide-react";
import EntityDirectory, { TYPE_META } from "@/components/crm/EntityDirectory";
import PageHeader from "@/components/shared/PageHeader";
import StatCard from "@/components/shared/StatCard";
import { useCrmEntities, type StoredEntityType } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import { daysOverdue, todayIso } from "@/utils/cashflow";
import { formatHkd } from "@/utils/format";
import type { KpiStat } from "@/types";

interface CrmSectionPageProps {
  type: StoredEntityType;
}

/**
 * One CRM screen per counterparty group.
 *
 * Each group gets the columns that matter to it — what a client owes, what
 * a supplier is owed, what a staff member costs — rather than one generic
 * directory with a type filter on top. The route decides the screen, so the
 * sidebar entry, the bookmark and the RBAC toggle all point at the same
 * thing.
 */
const CrmSectionPage = ({ type }: CrmSectionPageProps) => {
  const { getByType } = useCrmEntities();
  const { settlements } = useSettlements();

  const meta = TYPE_META[type];

  const entities = useMemo(() => getByType(type), [getByType, type]);

  /** The open money tied to this group of counterparties. */
  const money = useMemo(() => {
    const category = type === "client" ? "client_invoice" : "supplier_bill";
    // Every non-draft invoice/bill is lifetime revenue/spend; a draft is not money yet.
    const billed = settlements.filter(
      (record) => record.category === category && record.status !== "draft",
    );
    const open = billed.filter((record) => record.status !== "paid");
    const overdue = open.filter((record) => daysOverdue(record, todayIso()) > 0);
    return {
      lifetimeTotal: billed.reduce((sum, record) => sum + record.amountHkd, 0),
      baselineTotal: entities.reduce(
        (sum, entity) => sum + (entity.historicalAmountHkd ?? 0),
        0,
      ),
      openTotal: open.reduce((sum, record) => sum + record.amountHkd, 0),
      openCount: open.length,
      overdueTotal: overdue.reduce((sum, record) => sum + record.amountHkd, 0),
      overdueCount: overdue.length,
    };
  }, [settlements, type, entities]);

  const stats: KpiStat[] = useMemo(() => {
    if (type === "client") {
      return [
        {
          title: "Active Clients",
          value: String(entities.filter((e) => e.status === "active").length),
          change: String(entities.length) + " total",
          isPositive: true,
          icon: Building2,
          color: "text-[#0066cc]",
          bg: "bg-[#0066cc]/10",
        },
        {
          title: "Total Revenue",
          value: formatHkd(money.baselineTotal + money.lifetimeTotal),
          change: "baseline + invoiced",
          isPositive: true,
          icon: TrendingUp,
          color: "text-emerald-500",
          bg: "bg-emerald-100",
        },
        {
          title: "Open AR",
          value: formatHkd(money.openTotal),
          change: String(money.openCount) + " invoice(s)",
          isPositive: true,
          icon: Wallet,
          color: "text-emerald-500",
          bg: "bg-emerald-100",
        },
        {
          title: "Overdue AR",
          value: formatHkd(money.overdueTotal),
          change: String(money.overdueCount) + " late",
          isPositive: money.overdueCount === 0,
          icon: ArrowUpRight,
          color: money.overdueCount === 0 ? "text-emerald-500" : "text-rose-500",
          bg: money.overdueCount === 0 ? "bg-emerald-100" : "bg-rose-100",
        },
      ];
    }

    if (type === "supplier") {
      return [
        {
          title: "Active Suppliers",
          value: String(entities.filter((e) => e.status === "active").length),
          change: String(entities.length) + " total",
          isPositive: true,
          icon: Package,
          color: "text-[#0066cc]",
          bg: "bg-[#0066cc]/10",
        },
        {
          title: "Total Spend",
          value: formatHkd(money.baselineTotal + money.lifetimeTotal),
          change: "baseline + billed",
          isPositive: true,
          icon: TrendingUp,
          color: "text-amber-500",
          bg: "bg-amber-100",
        },
        {
          title: "Open AP",
          value: formatHkd(money.openTotal),
          change: String(money.openCount) + " bill(s)",
          isPositive: true,
          icon: Wallet,
          color: "text-amber-500",
          bg: "bg-amber-100",
        },
        {
          title: "Overdue AP",
          value: formatHkd(money.overdueTotal),
          change: String(money.overdueCount) + " late",
          isPositive: money.overdueCount === 0,
          icon: ArrowUpRight,
          color: money.overdueCount === 0 ? "text-emerald-500" : "text-rose-500",
          bg: money.overdueCount === 0 ? "bg-emerald-100" : "bg-rose-100",
        },
      ];
    }

    const monthly = entities.reduce(
      (sum, entity) => sum + (entity.payoutDetails?.monthlyBaseAmount ?? 0),
      0,
    );
    return [
      {
        title: "Staff",
        value: String(entities.length),
        change: String(entities.filter((e) => e.status === "active").length) + " active",
        isPositive: true,
        icon: UserCog,
        color: "text-[#0066cc]",
        bg: "bg-[#0066cc]/10",
      },
      {
        title: "Monthly Base Payout",
        value: formatHkd(monthly),
        change: "recurring",
        isPositive: true,
        icon: Wallet,
        color: "text-amber-500",
        bg: "bg-amber-100",
      },
      {
        title: "On Monthly Payout",
        value: String(
          entities.filter((entity) => (entity.payoutDetails?.monthlyBaseAmount ?? 0) > 0).length,
        ),
        change: "recurring",
        isPositive: true,
        icon: ArrowUpRight,
        color: "text-emerald-500",
        bg: "bg-emerald-100",
      },
    ];
  }, [entities, money, type]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={meta.label}
        description={meta.blurb}
        actions={
          type === "client" ? (
            <Link
              to="/campaigns/sales"
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#0066cc] text-white rounded-lg text-sm font-medium hover:bg-[#0052a3]"
            >
              <Briefcase size={16} /> Sales Pool
            </Link>
          ) : null
        }
      />

      <div
        className={
          "grid grid-cols-1 sm:grid-cols-2 gap-4 " +
          (type === "staff" ? "xl:grid-cols-3" : "xl:grid-cols-4")
        }
      >
        {stats.map((stat) => (
          <StatCard key={stat.title} {...stat} />
        ))}
      </div>

      <EntityDirectory type={type} />
    </div>
  );
};

export default CrmSectionPage;
