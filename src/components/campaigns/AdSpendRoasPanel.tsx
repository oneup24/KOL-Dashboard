import { Fragment, useId, useMemo, useState, type FormEvent } from "react";
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  Pencil,
  Plus,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import EmptyState from "@/components/shared/EmptyState";
import SectionCard from "@/components/shared/SectionCard";
import StatCard from "@/components/shared/StatCard";
import { useAdSpend } from "@/context/AdSpendContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useSettlements } from "@/context/SettlementsContext";
import {
  adRowTotals,
  adSpendTotals,
  formatRoas,
  formatRoiPct,
  topLevelAdRows,
} from "@/utils/adSpend";
import { workspaceMarketingTotals } from "@/utils/campaignMetrics";
import { formatHkd } from "@/utils/format";
import type { KpiStat, MarketingAdRow } from "@/types";

/** "YYYY-MM" for the current calendar month. */
const currentPeriod = (): string => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return now.getFullYear() + "-" + month;
};

const parseAmount = (raw: string): number => {
  const value = Number(raw.trim().replace(/,/g, ""));
  return Number.isFinite(value) ? value : 0;
};

const isValidAmount = (raw: string): boolean => {
  const trimmed = raw.trim().replace(/,/g, "");
  if (trimmed === "") return true;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0;
};

const inputClass =
  "w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100";

interface AdRowFormValues {
  period: string;
  channel: string;
  label: string;
  spendHkd: number;
  revenueHkd: number;
  notes?: string;
}

interface AdRowFormProps {
  title: string;
  hint: string;
  initialPeriod: string;
  initialChannel?: string;
  submitLabel: string;
  onSubmit: (values: AdRowFormValues) => void;
  onCancel: () => void;
}

/** The inline form used for both new top-level rows and new sub-rows. */
const AdRowForm = ({
  title,
  hint,
  initialPeriod,
  initialChannel,
  submitLabel,
  onSubmit,
  onCancel,
}: AdRowFormProps) => {
  const uid = useId();
  const [period, setPeriod] = useState(initialPeriod);
  const [channel, setChannel] = useState(initialChannel ?? "");
  const [label, setLabel] = useState("");
  const [spend, setSpend] = useState("");
  const [revenue, setRevenue] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!label.trim()) {
      setError("Label is required — say what the spend was for.");
      return;
    }
    if (!isValidAmount(spend) || !isValidAmount(revenue)) {
      setError("Spend and revenue must be zero or a positive number.");
      return;
    }
    onSubmit({
      period: period.trim(),
      channel: channel.trim(),
      label: label.trim(),
      spendHkd: parseAmount(spend),
      revenueHkd: parseAmount(revenue),
      notes: notes.trim() || undefined,
    });
  };

  const labelClass =
    "block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5";

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="rounded-xl border border-[#0066cc]/20 bg-[#0066cc]/5 p-4 space-y-3"
    >
      <div>
        <p className="text-sm font-semibold text-slate-900">{title}</p>
        <p className="text-xs text-slate-500 mt-0.5">{hint}</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <div>
          <label htmlFor={uid + "-period"} className={labelClass}>
            Period
          </label>
          <input
            id={uid + "-period"}
            type="text"
            value={period}
            onChange={(event) => setPeriod(event.target.value)}
            placeholder="2026-12"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor={uid + "-channel"} className={labelClass}>
            Channel
          </label>
          <input
            id={uid + "-channel"}
            type="text"
            value={channel}
            onChange={(event) => setChannel(event.target.value)}
            placeholder="Meta Ads"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor={uid + "-label"} className={labelClass}>
            Label<span className="text-rose-500 ml-0.5">*</span>
          </label>
          <input
            id={uid + "-label"}
            type="text"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Holiday retargeting"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor={uid + "-spend"} className={labelClass}>
            Spend (HKD)
          </label>
          <input
            id={uid + "-spend"}
            type="number"
            min="0"
            step="0.01"
            value={spend}
            onChange={(event) => setSpend(event.target.value)}
            placeholder="0"
            className={inputClass + " tabular-nums"}
          />
        </div>
        <div>
          <label htmlFor={uid + "-revenue"} className={labelClass}>
            Revenue (HKD)
          </label>
          <input
            id={uid + "-revenue"}
            type="number"
            min="0"
            step="0.01"
            value={revenue}
            onChange={(event) => setRevenue(event.target.value)}
            placeholder="0"
            className={inputClass + " tabular-nums"}
          />
        </div>
        <div>
          <label htmlFor={uid + "-notes"} className={labelClass}>
            Notes
          </label>
          <input
            id={uid + "-notes"}
            type="text"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Optional"
            className={inputClass}
          />
        </div>
      </div>
      {error ? (
        <p className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
          {error}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0066cc] text-white rounded-lg text-xs font-medium hover:bg-[#0052a3]"
        >
          <Plus size={13} /> {submitLabel}
        </button>
      </div>
    </form>
  );
};

type AddTarget = { kind: "top" } | { kind: "child"; parentId: string } | null;

/**
 * The lightweight Ad Spend & ROAS tracker.
 *
 * Intentionally not an ads manager: no impressions, CTR or CPM. It records
 * what was spent and what came back, period by period, with sub-rows that
 * roll up into their parent so the same money is never counted twice.
 */
const AdSpendRoasPanel = () => {
  const { adRows, addAdRow, updateAdRow, deleteAdRow } = useAdSpend();
  const { campaigns } = useCampaigns();
  const { settlements } = useSettlements();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [addTarget, setAddTarget] = useState<AddTarget>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editSpend, setEditSpend] = useState("");
  const [editRevenue, setEditRevenue] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const parents = useMemo(() => topLevelAdRows(adRows), [adRows]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string, MarketingAdRow[]>();
    for (const row of adRows) {
      if (!row.parentId) continue;
      const list = map.get(row.parentId) ?? [];
      list.push(row);
      map.set(row.parentId, list);
    }
    for (const list of map.values()) {
      list.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    }
    return map;
  }, [adRows]);

  const totals = useMemo(() => adSpendTotals(adRows), [adRows]);

  const blended = useMemo(
    () => workspaceMarketingTotals(campaigns, adRows, settlements),
    [campaigns, adRows, settlements],
  );
  const blendedSpend = blended.spendHkd;
  const blendedRevenue = blended.revenueHkd;

  const stats: KpiStat[] = useMemo(() => {
    const adRoas = formatRoas(totals.revenueHkd, totals.spendHkd);
    const blendedRoi = formatRoiPct(blendedRevenue, blendedSpend);
    const rowCount = adRows.length;
    return [
      {
        title: "Total Ad Spend",
        value: formatHkd(totals.spendHkd),
        change: rowCount === 0 ? "No rows yet" : rowCount + " row" + (rowCount === 1 ? "" : "s"),
        isPositive: true,
        icon: Wallet,
        color: "text-[#0066cc]",
        bg: "bg-[#0066cc]/10",
      },
      {
        title: "Total Ad Revenue",
        value: formatHkd(totals.revenueHkd),
        change: totals.spendHkd > 0 ? "ROAS " + adRoas : "No spend yet",
        isPositive: totals.revenueHkd >= totals.spendHkd,
        icon: TrendingUp,
        color: totals.revenueHkd >= totals.spendHkd ? "text-emerald-500" : "text-amber-500",
        bg: totals.revenueHkd >= totals.spendHkd ? "bg-emerald-100" : "bg-amber-100",
      },
      {
        title: "Ad ROAS",
        value: adRoas,
        change: totals.spendHkd > 0 ? "Revenue ÷ spend" : "No spend yet",
        isPositive: totals.spendHkd > 0 && totals.revenueHkd >= totals.spendHkd,
        icon: TrendingUp,
        color: "text-violet-500",
        bg: "bg-violet-100",
      },
      {
        title: "Blended Net ROI",
        value: blendedRoi,
        change:
          blendedSpend > 0
            ? "(Revenue − Spend) ÷ Spend · " + formatHkd(blendedSpend) + " spend"
            : "No spend yet",
        isPositive: blendedSpend > 0 && blendedRevenue >= blendedSpend,
        icon: BarChart3,
        color: "text-[#0066cc]",
        bg: "bg-[#0066cc]/10",
      },
    ];
  }, [adRows.length, totals, blendedRevenue, blendedSpend]);

  const startAddTop = () => {
    setEditingId(null);
    setEditError(null);
    setAddTarget({ kind: "top" });
  };

  const startAddChild = (parentId: string) => {
    setEditingId(null);
    setEditError(null);
    setAddTarget({ kind: "child", parentId });
    setExpanded((prev) => ({ ...prev, [parentId]: true }));
  };

  const submitNewRow = (values: AdRowFormValues) => {
    if (addTarget?.kind === "child") {
      addAdRow({ ...values, parentId: addTarget.parentId });
      setExpanded((prev) => ({ ...prev, [addTarget.parentId]: true }));
    } else {
      addAdRow(values);
    }
    setAddTarget(null);
  };

  const startEdit = (row: MarketingAdRow) => {
    setAddTarget(null);
    setEditingId(row.id);
    setEditLabel(row.label);
    setEditSpend(String(row.spendHkd));
    setEditRevenue(String(row.revenueHkd));
    setEditError(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditError(null);
  };

  const saveEdit = (row: MarketingAdRow, rolledUp: boolean) => {
    if (!editLabel.trim()) {
      setEditError("Label is required.");
      return;
    }
    if (!rolledUp && (!isValidAmount(editSpend) || !isValidAmount(editRevenue))) {
      setEditError("Spend and revenue must be zero or a positive number.");
      return;
    }
    if (rolledUp) {
      // A parent with sub-rows displays the children's sum, so only its
      // label is editable — the numbers live on the sub-rows below it.
      updateAdRow(row.id, { label: editLabel.trim() });
    } else {
      updateAdRow(row.id, {
        label: editLabel.trim(),
        spendHkd: parseAmount(editSpend),
        revenueHkd: parseAmount(editRevenue),
      });
    }
    setEditingId(null);
    setEditError(null);
  };

  const handleDelete = (row: MarketingAdRow, childCount: number) => {
    if (childCount > 0) {
      const ok = window.confirm(
        "Delete “" +
          row.label +
          "” and its " +
          childCount +
          " sub-row" +
          (childCount === 1 ? "" : "s") +
          "? Their spend and revenue will be removed from the totals too.",
      );
      if (!ok) return;
    }
    if (editingId) {
      const editingRow = adRows.find((candidate) => candidate.id === editingId);
      if (editingRow && (editingRow.id === row.id || editingRow.parentId === row.id)) {
        cancelEdit();
      }
    }
    deleteAdRow(row.id);
  };

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderRow = (
    row: MarketingAdRow,
    isChild: boolean,
    children: MarketingAdRow[],
  ) => {
    const hasChildren = !isChild && children.length > 0;
    const isExpanded = expanded[row.id] === true;
    const displayed = adRowTotals(row, children);
    const isEditing = editingId === row.id;
    const rowClass = isChild
      ? "bg-slate-50/60 hover:bg-slate-100/60 transition-colors"
      : hasChildren
        ? "bg-white"
        : "hover:bg-slate-50 transition-colors";

    const smallInput =
      "px-2 py-1 bg-white border border-slate-300 rounded-md text-xs outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-100";

    return (
      <tr className={rowClass}>
        <td className="px-4 py-3 align-top whitespace-nowrap">
          <span className="text-xs font-medium text-slate-600 tabular-nums">
            {row.period || "—"}
          </span>
        </td>
        <td className="px-4 py-3 align-top">
          <span className="text-xs text-slate-600">{row.channel || "—"}</span>
        </td>
        <td className="px-4 py-3 align-top">
          <div className="flex items-start gap-2">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleExpanded(row.id)}
                aria-expanded={isExpanded}
                aria-label={
                  (isExpanded ? "Collapse" : "Expand") +
                  " sub-rows for " +
                  (row.label || "this row")
                }
                className="mt-0.5 text-slate-400 hover:text-slate-700 shrink-0"
              >
                {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>
            ) : isChild ? (
              <CornerDownRight size={13} className="mt-1 shrink-0 text-slate-300" />
            ) : (
              <span className="inline-block w-[15px] shrink-0" />
            )}
            <div className="min-w-0">
              {isEditing ? (
                <input
                  type="text"
                  value={editLabel}
                  onChange={(event) => setEditLabel(event.target.value)}
                  aria-label={"Label for " + (row.label || "row")}
                  className={smallInput + " w-full min-w-[140px]"}
                />
              ) : (
                <p className="text-sm font-medium text-slate-900">
                  {row.label || "Untitled row"}
                </p>
              )}
              {hasChildren ? (
                <p className="text-[11px] text-slate-400 mt-0.5">
                  rolled up from {children.length} sub-row{children.length === 1 ? "" : "s"}
                </p>
              ) : row.notes ? (
                <p className="text-[11px] text-slate-400 mt-0.5">{row.notes}</p>
              ) : null}
              {isEditing && hasChildren ? (
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Spend &amp; revenue are the sum of its sub-rows.
                </p>
              ) : null}
              {isEditing && editError ? (
                <p className="text-[11px] text-rose-600 mt-1">{editError}</p>
              ) : null}
            </div>
          </div>
        </td>
        <td className="px-4 py-3 align-top text-right whitespace-nowrap">
          {isEditing && !hasChildren ? (
            <input
              type="number"
              min="0"
              step="0.01"
              value={editSpend}
              onChange={(event) => setEditSpend(event.target.value)}
              aria-label={"Spend HKD for " + (row.label || "row")}
              className={smallInput + " w-24 text-right tabular-nums"}
            />
          ) : (
            <span
              className={
                "text-sm tabular-nums " +
                (hasChildren ? "font-semibold text-slate-900" : "text-slate-700")
              }
            >
              {formatHkd(displayed.spendHkd)}
            </span>
          )}
        </td>
        <td className="px-4 py-3 align-top text-right whitespace-nowrap">
          {isEditing && !hasChildren ? (
            <input
              type="number"
              min="0"
              step="0.01"
              value={editRevenue}
              onChange={(event) => setEditRevenue(event.target.value)}
              aria-label={"Revenue HKD for " + (row.label || "row")}
              className={smallInput + " w-24 text-right tabular-nums"}
            />
          ) : (
            <span
              className={
                "text-sm tabular-nums " +
                (hasChildren ? "font-semibold text-slate-900" : "text-slate-700")
              }
            >
              {formatHkd(displayed.revenueHkd)}
            </span>
          )}
        </td>
        <td className="px-4 py-3 align-top text-right whitespace-nowrap">
          <span className="text-sm text-slate-700 tabular-nums">
            {formatRoas(displayed.revenueHkd, displayed.spendHkd)}
          </span>
        </td>
        <td className="px-4 py-3 align-top text-right">
          {isEditing ? (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => saveEdit(row, hasChildren)}
                aria-label={"Save changes to " + (row.label || "row")}
                className="inline-flex items-center gap-1 px-2 py-1.5 bg-[#0066cc] text-white text-xs font-medium rounded-md hover:bg-[#0052a3]"
              >
                <Check size={13} /> Save
              </button>
              <button
                type="button"
                onClick={cancelEdit}
                aria-label={"Cancel editing " + (row.label || "row")}
                className="p-1.5 border border-slate-200 bg-white text-slate-500 rounded-md hover:bg-slate-50"
              >
                <X size={13} />
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center justify-end gap-1">
              {!isChild ? (
                <button
                  type="button"
                  onClick={() => startAddChild(row.id)}
                  className="inline-flex items-center gap-1 px-2 py-1.5 border border-slate-200 bg-white text-slate-600 text-xs font-medium rounded-md hover:bg-slate-50 whitespace-nowrap"
                >
                  <Plus size={12} /> Sub-row
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => startEdit(row)}
                aria-label={"Edit " + (row.label || "row")}
                title="Edit label, spend and revenue"
                className="p-1.5 border border-slate-200 bg-white text-slate-500 rounded-md hover:bg-slate-50 hover:text-slate-800"
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
                onClick={() => handleDelete(row, hasChildren ? children.length : 0)}
                aria-label={"Delete " + (row.label || "row")}
                title="Delete row"
                className="p-1.5 border border-slate-200 bg-white text-rose-500 rounded-md hover:bg-rose-50"
              >
                <Trash2 size={13} />
              </button>
            </div>
          )}
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((stat) => (
          <StatCard key={stat.title} {...stat} />
        ))}
      </div>

      <SectionCard
        title="Ad Spend Rows"
        description="Periods, channels and sub-row breakdowns. A parent row with sub-rows displays their sum so nothing is double-counted."
        action={
          <button
            type="button"
            onClick={startAddTop}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0066cc] text-white rounded-lg text-xs font-medium hover:bg-[#0052a3]"
          >
            <Plus size={14} /> Add Ad Row
          </button>
        }
      >
        {addTarget?.kind === "top" ? (
          <div className={parents.length > 0 ? "mb-4" : ""}>
            <AdRowForm
              title="New ad row"
              hint="A top-level row for a period and channel. Add sub-rows under it later to break the numbers down."
              initialPeriod={currentPeriod()}
              submitLabel="Add row"
              onSubmit={submitNewRow}
              onCancel={() => setAddTarget(null)}
            />
          </div>
        ) : null}

        {parents.length === 0 ? (
          addTarget?.kind === "top" ? null : (
            <EmptyState
              icon={BarChart3}
              title="No ad spend rows yet"
              description="Add a row for each period and channel. Add sub-rows under a row for a breakdown — the parent rolls them up so nothing is double-counted."
            />
          )
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200/80">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-slate-50 text-slate-500 uppercase text-xs tracking-wider">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold">Period</th>
                  <th className="px-4 py-3 text-left font-semibold">Channel</th>
                  <th className="px-4 py-3 text-left font-semibold">Label</th>
                  <th className="px-4 py-3 text-right font-semibold">Spend (HKD)</th>
                  <th className="px-4 py-3 text-right font-semibold">Revenue (HKD)</th>
                  <th className="px-4 py-3 text-right font-semibold">ROAS</th>
                  <th className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {parents.map((parent) => {
                  const children = childrenByParent.get(parent.id) ?? [];
                  const isAddingChild =
                    addTarget?.kind === "child" && addTarget.parentId === parent.id;
                  const isExpanded = expanded[parent.id] === true;
                  return (
                    <Fragment key={parent.id}>
                      {renderRow(parent, false, children)}
                      {isAddingChild ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-4 bg-slate-50/60">
                            <AdRowForm
                              title={"New sub-row under “" + (parent.label || "Untitled row") + "”"}
                              hint="A sub-row replaces the parent's displayed Spend & Revenue with the sum of its children — the parent's own stored figures stop counting."
                              initialPeriod={parent.period || currentPeriod()}
                              initialChannel={parent.channel}
                              submitLabel="Add sub-row"
                              onSubmit={submitNewRow}
                              onCancel={() => setAddTarget(null)}
                            />
                          </td>
                        </tr>
                      ) : null}
                      {children.length > 0 && isExpanded
                        ? children.map((child) => (
                            <Fragment key={child.id}>{renderRow(child, true, [])}</Fragment>
                          ))
                        : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
};

export default AdSpendRoasPanel;
