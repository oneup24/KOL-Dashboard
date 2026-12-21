import { useMemo, useState } from "react";
import { Download, FileText } from "lucide-react";
import { Link } from "react-router-dom";
import BookkeepingControls from "@/components/settlements/BookkeepingControls";
import SectionCard from "@/components/shared/SectionCard";
import { useSettlements } from "@/context/SettlementsContext";
import {
  ACCOUNTING_FORMATS,
  buildAccountingFiles,
  downloadAccountingCsv,
  type AccountingFormat,
} from "@/utils/accountingExport";
import type { BookkeepingPeriod, PnlBasis } from "@/utils/bookkeeping";
import { formatHkd } from "@/utils/format";

const hkd = (value: number): string =>
  value < 0 ? `-${formatHkd(Math.abs(value))}` : formatHkd(value);

/**
 * Multi-format CPA & accounting export panel.
 *
 * Reuses the same period + basis filters as the management P&L so the live
 * preview and every downloaded CSV describe the same set of records.
 */
const AccountingExportPanel = () => {
  const { settlements } = useSettlements();
  const [period, setPeriod] = useState<BookkeepingPeriod>("hk_fy_current");
  const [basis, setBasis] = useState<PnlBasis>("approved_plus");
  const [selectedFormat, setSelectedFormat] = useState<AccountingFormat>("cpa_standard");

  const bundle = useMemo(
    () => buildAccountingFiles(settlements, { period, basis }),
    [settlements, period, basis],
  );

  const selectedMeta =
    ACCOUNTING_FORMATS.find((format) => format.id === selectedFormat) ?? ACCOUNTING_FORMATS[0];
  const selectedFiles = bundle.filesByFormat[selectedFormat];

  const summary = [
    { label: "Row count", value: String(bundle.filteredCount) },
    { label: "Total Income HK$", value: hkd(bundle.totalIncomeHkd) },
    { label: "Total Expenses HK$", value: hkd(bundle.totalExpensesHkd) },
    { label: "Net HK$", value: hkd(bundle.netHkd) },
  ];

  return (
    <div className="space-y-4">
      <SectionCard
        title="Accounting Export"
        description="Operational CSV exports for your CPA or accounting software — RFC 4180 escaped, UTF-8 with BOM."
      >
        <BookkeepingControls
          period={period}
          onPeriodChange={setPeriod}
          basis={basis}
          onBasisChange={setBasis}
        />

        <div className="mt-4 border-t border-slate-100 pt-4">
          <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-2">
            Export Preview · {bundle.periodLabel}
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
            {summary.map((item) => (
              <div
                key={item.label}
                className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5"
              >
                <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  {item.label}
                </p>
                <p
                  className="text-sm sm:text-base font-bold text-slate-900 tabular-nums mt-0.5 truncate"
                  title={item.value}
                >
                  {item.value}
                </p>
              </div>
            ))}
          </div>
        </div>
      </SectionCard>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-800">Choose export format</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {ACCOUNTING_FORMATS.map((format) => {
            const active = selectedFormat === format.id;
            const fileCount = bundle.filesByFormat[format.id].length;
            return (
              <button
                key={format.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedFormat(format.id)}
                className={`min-w-0 text-left rounded-xl border p-4 transition-colors ${
                  active
                    ? "border-[#0066cc] bg-[#eef5fd] ring-1 ring-[#0066cc]/20"
                    : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                      active ? "bg-[#0066cc] text-white" : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    <FileText size={17} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 break-words">
                      {format.name}
                    </p>
                    <p className="text-[11px] font-medium text-slate-500">{format.zh}</p>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      {format.description}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-2">
                      {fileCount} CSV file{fileCount === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <SectionCard
        title={`Download — ${selectedMeta.name} · ${selectedMeta.zh}`}
        description={selectedMeta.description}
      >
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 overflow-hidden">
          {selectedFiles.map((file) => (
            <li
              key={file.id}
              className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 sm:p-4 bg-white"
            >
              <div className="min-w-0 flex-1">
                <p className="font-mono text-xs sm:text-sm font-semibold text-slate-800 break-all">
                  {file.filename}
                </p>
                <p className="text-xs text-slate-500 mt-0.5 break-words">{file.description}</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {file.rowCount} data row{file.rowCount === 1 ? "" : "s"} · UTF-8 BOM CSV
                </p>
              </div>
              <button
                type="button"
                onClick={() => downloadAccountingCsv(file.filename, file.csv)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800 shrink-0"
              >
                <Download size={14} /> Download CSV
              </button>
            </li>
          ))}
        </ul>
        {selectedFormat === "cpa_standard" ? (
          <p className="mt-3 text-xs text-slate-500">
            Download all four files individually for a complete HK CPA year-end handoff.
          </p>
        ) : null}
      </SectionCard>

      <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 leading-relaxed">
        Need live 2-way or automated sync? Use{" "}
        <Link
          to="/settings"
          className="font-medium text-[#0066cc] underline underline-offset-2"
        >
          Xero Sync in Settings
        </Link>{" "}
        (QBO API &amp; bank CSV matching coming in M11B / future roadmap).
      </p>
      <p className="text-[11px] text-slate-400 leading-relaxed">
        CSV exports are operational bookkeeping files for your CPA or accounting software — not
        a statutory audited financial statement.
      </p>
    </div>
  );
};

export default AccountingExportPanel;
