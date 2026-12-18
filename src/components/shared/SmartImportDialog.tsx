import { useEffect, useId, useMemo, useState, type ChangeEvent } from "react";
import { CheckCircle2, Download, Upload, X } from "lucide-react";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useKol } from "@/context/KolContext";
import {
  autoMatchColumns,
  buildDemoCsv,
  demoSheetFor,
  fieldSpecsFor,
  parseImportNumber,
  parseTabularText,
  splitImportList,
  type ImportKind,
} from "@/utils/csvImport";
import { parseKolSourceInput } from "@/utils/kolUrl";
import type { CrmEntity, Kol, PayoutMethod } from "@/types";

interface SmartImportDialogProps {
  kind: ImportKind;
  onClose: () => void;
}

const kindMeta: Record<ImportKind, { title: string; fileName: string }> = {
  client: { title: "Clients", fileName: "legionone-clients-demo.csv" },
  supplier: { title: "Suppliers", fileName: "legionone-suppliers-demo.csv" },
  staff: { title: "Staff", fileName: "legionone-staff-demo.csv" },
  kol: { title: "KOLs", fileName: "legionone-kols-demo.csv" },
};

const inputClass =
  "w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none";

/**
 * The universal Excel / CSV smart column mapper.
 *
 * Step 1: download a demo sheet, upload a .csv/.tsv, or paste straight from
 * Excel / Google Sheets. Step 2: map columns with auto-matching, Required
 * and Boss Metric badges. Step 3: preview 5 rows, pick what to do with
 * duplicates, and import with a plain Imported / Updated / Skipped summary.
 */
const SmartImportDialog = ({ kind, onClose }: SmartImportDialogProps) => {
  const { entities, addEntity, updateEntity } = useCrmEntities();
  const { kols, addKol, updateKol } = useKol();
  const uid = useId();
  const meta = kindMeta[kind];
  const fields = useMemo(() => fieldSpecsFor(kind), [kind]);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [rawText, setRawText] = useState("");
  const [source, setSource] = useState<{ headers: string[]; rows: string[][] }>({
    headers: [],
    rows: [],
  });
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [duplicatePolicy, setDuplicatePolicy] = useState<"skip" | "update">("skip");
  const [result, setResult] = useState<{
    imported: number;
    updated: number;
    skipped: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Escape closes the dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const loadRaw = (text: string) => {
    setError(null);
    if (/^\s*PK/.test(text)) {
      setError(
        "This looks like an .xlsx workbook. Open it in Excel or Google Sheets, copy the cells, and paste them below (or save as CSV first).",
      );
      return;
    }
    const parsed = parseTabularText(text);
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      setError("Paste a header row and at least one data row to continue.");
      return;
    }
    setSource(parsed);
    setRawText(text);
    setMapping(autoMatchColumns(parsed.headers, fields));
    setResult(null);
    setStep(2);
  };

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void file
      .text()
      .then((text) => loadRaw(text))
      .catch(() => {
        setError("Could not read that file. Try copying the cells and pasting them below.");
      });
  };

  const downloadDemo = () => {
    const sheet = demoSheetFor(kind);
    const csv = buildDemoCsv(sheet.headers, sheet.rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = meta.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const missingRequired = useMemo(
    () => fields.filter((field) => field.required && (mapping[field.key] ?? -1) < 0),
    [fields, mapping],
  );

  const mappedFields = useMemo(
    () => fields.filter((field) => (mapping[field.key] ?? -1) >= 0),
    [fields, mapping],
  );

  const readCell = (row: string[], key: string): string => {
    const index = mapping[key] ?? -1;
    if (index < 0) return "";
    return (row[index] ?? "").trim();
  };

  const sampleFor = (key: string): string => {
    const index = mapping[key] ?? -1;
    if (index < 0) return "";
    return (source.rows[0]?.[index] ?? "").trim();
  };

  const parseDay = (raw: string): number | undefined => {
    const value = parseImportNumber(raw);
    if (value === undefined) return undefined;
    if (!Number.isInteger(value) || value < 1 || value > 31) return undefined;
    return value;
  };

  const runEntityImport = () => {
    if (kind === "kol") return;
    let imported = 0;
    let updated = 0;
    let skipped = 0;
    const nameKey = (value: string) => value.trim().toLowerCase();

    const existingByName = new Map<string, CrmEntity>();
    for (const item of entities) {
      if (item.type !== kind) continue;
      existingByName.set(nameKey(item.name), item);
    }

    if (kind === "staff") {
      for (const row of source.rows) {
        const name = readCell(row, "name");
        if (!name) {
          skipped += 1;
          continue;
        }
        const existing = existingByName.get(nameKey(name));
        const contactPerson = readCell(row, "contactPerson");
        const whatsapp = readCell(row, "whatsapp");
        const email = readCell(row, "email");
        const notes = readCell(row, "notes");
        const tags = splitImportList(readCell(row, "tags"));
        const roleTitle = readCell(row, "roleTitle");
        const salary = parseImportNumber(readCell(row, "monthlyBaseAmount"));
        const payoutDay = parseDay(readCell(row, "payoutDayOfMonth"));

        if (existing) {
          if (duplicatePolicy === "skip") {
            skipped += 1;
            continue;
          }
          const existingPayout = existing.payoutDetails;
          const nextPayout =
            salary !== undefined || payoutDay !== undefined || existingPayout !== undefined
              ? {
                  method: existingPayout?.method ?? ("bank_transfer" as PayoutMethod),
                  accountName: existingPayout?.accountName ?? "",
                  accountRef: existingPayout?.accountRef ?? "",
                  bankName: existingPayout?.bankName,
                  monthlyBaseAmount: salary ?? existingPayout?.monthlyBaseAmount,
                  payoutDayOfMonth: payoutDay ?? existingPayout?.payoutDayOfMonth,
                }
              : undefined;
          updateEntity(existing.id, {
            ...(contactPerson ? { contactPerson } : {}),
            ...(whatsapp ? { whatsapp } : {}),
            ...(email ? { email } : {}),
            ...(notes ? { notes } : {}),
            ...(tags.length > 0 ? { tags } : {}),
            ...(roleTitle
              ? { staffProfile: { ...(existing.staffProfile ?? {}), roleTitle } }
              : {}),
            ...(nextPayout ? { payoutDetails: nextPayout } : {}),
          });
          updated += 1;
          continue;
        }

        const payoutDetails =
          salary !== undefined || payoutDay !== undefined
            ? {
                method: "bank_transfer" as PayoutMethod,
                accountName: contactPerson || name,
                accountRef: "",
                monthlyBaseAmount: salary,
                payoutDayOfMonth: payoutDay,
              }
            : undefined;
        const created = addEntity({
          type: "staff",
          name,
          contactPerson: contactPerson || undefined,
          whatsapp,
          email,
          status: "active",
          tags,
          notes: notes || undefined,
          payoutDetails,
          staffProfile: roleTitle ? { roleTitle } : undefined,
        });
        existingByName.set(nameKey(created.name), created);
        imported += 1;
      }
    } else {
      for (const row of source.rows) {
        const name = readCell(row, "name");
        if (!name) {
          skipped += 1;
          continue;
        }
        const existing = existingByName.get(nameKey(name));
        const contactPerson = readCell(row, "contactPerson");
        const whatsapp = readCell(row, "whatsapp");
        const email = readCell(row, "email");
        const notes = readCell(row, "notes");
        const tags = splitImportList(readCell(row, "tags"));
        const category = readCell(row, "category");
        const folderUrl = readCell(row, "folderUrl");
        const historical = parseImportNumber(readCell(row, "historicalAmountHkd"));

        if (existing) {
          if (duplicatePolicy === "skip") {
            skipped += 1;
            continue;
          }
          updateEntity(existing.id, {
            ...(contactPerson ? { contactPerson } : {}),
            ...(whatsapp ? { whatsapp } : {}),
            ...(email ? { email } : {}),
            ...(notes ? { notes } : {}),
            ...(tags.length > 0 ? { tags } : {}),
            ...(category ? { category } : {}),
            ...(folderUrl ? { folderUrl } : {}),
            ...(historical !== undefined ? { historicalAmountHkd: historical } : {}),
          });
          updated += 1;
          continue;
        }

        const created = addEntity({
          type: kind,
          name,
          contactPerson: contactPerson || undefined,
          whatsapp,
          email,
          status: "active",
          tags,
          notes: notes || undefined,
          category: category || undefined,
          folderUrl: folderUrl || undefined,
          historicalAmountHkd: historical,
        });
        existingByName.set(nameKey(created.name), created);
        imported += 1;
      }
    }

    setResult({ imported, updated, skipped });
  };

  const runKolImport = () => {
    let imported = 0;
    let updated = 0;
    let skipped = 0;

    const byHandle = new Map<string, Kol>();
    for (const kol of kols) byHandle.set(kol.handle, kol);

    for (const row of source.rows) {
      const name = readCell(row, "name");
      const rawHandle = readCell(row, "handle");
      const rawProfile = readCell(row, "profileUrl");
      const parsed = parseKolSourceInput(rawProfile || rawHandle);
      const handle = parsed.handle;
      if (!name || !handle) {
        skipped += 1;
        continue;
      }
      const existing = byHandle.get(handle);
      const whatsapp = readCell(row, "whatsapp");
      const email = readCell(row, "email");
      const followers = parseImportNumber(readCell(row, "followers"));
      const rawRate = readCell(row, "rateCard");
      const rateCard = rawRate
        ? /^[\d,.]+$/.test(rawRate)
          ? "$" + rawRate
          : rawRate
        : "";
      const lists = splitImportList(readCell(row, "lists"));
      const tags = splitImportList(readCell(row, "tags"));
      const notes = readCell(row, "notes");
      const profileUrl =
        parsed.profileUrl ||
        (rawProfile && /^https?:/i.test(rawProfile) ? rawProfile : undefined);

      if (existing) {
        if (duplicatePolicy === "skip") {
          skipped += 1;
          continue;
        }
        updateKol(existing.id, {
          ...(whatsapp ? { whatsapp } : {}),
          ...(email ? { email } : {}),
          ...(followers !== undefined ? { followers } : {}),
          ...(rateCard ? { rateCard } : {}),
          ...(lists.length > 0 ? { lists } : {}),
          ...(tags.length > 0 ? { tags } : {}),
          ...(notes ? { notes } : {}),
          ...(profileUrl ? { profileUrl } : {}),
        });
        updated += 1;
        continue;
      }

      const platform = parsed.platform ?? "Instagram";
      const created = addKol({
        name,
        handle,
        platform,
        platforms: [platform],
        primaryPlatform: platform,
        followers: followers ?? 0,
        whatsapp,
        email,
        rateCard: rateCard || "$0",
        lists: lists.length > 0 ? lists : undefined,
        tags,
        notes: notes || undefined,
        profileUrl,
        niches: [],
        region: "HK",
        tier: "Micro",
        source: "inbound",
        status: "active",
      });
      byHandle.set(created.handle, created);
      imported += 1;
    }

    setResult({ imported, updated, skipped });
  };

  const runImport = () => {
    setError(null);
    try {
      if (kind === "kol") runKolImport();
      else runEntityImport();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "The import stopped before finishing.",
      );
    }
  };

  const stepTitle =
    step === 1
      ? "Step 1 of 3 · Upload or Paste Data"
      : step === 2
        ? "Step 2 of 3 · Map Your Columns"
        : "Step 3 of 3 · Preview & Import";

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={uid + "-title"}
        className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-3 flex-shrink-0">
          <div>
            <h3 id={uid + "-title"} className="text-lg font-bold text-slate-800">
              Import Excel / CSV — {meta.title}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">{stepTitle}</p>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        {kind === "staff" ? (
          <p className="px-6 py-2 text-[11px] text-slate-500 bg-slate-50 border-b border-slate-100 flex-shrink-0">
            Imported salary fields track operational payouts only — zero MPF / 418
            calculation.
          </p>
        ) : null}

        {result ? (
          <div className="flex-1 overflow-auto p-8 flex flex-col items-center justify-center text-center">
            <CheckCircle2 size={40} className="text-emerald-500" />
            <h4 className="mt-3 text-base font-semibold text-slate-900">Import complete</h4>
            <p className="mt-1 text-sm text-slate-600">
              Imported {result.imported}, Updated {result.updated}, Skipped {result.skipped}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 px-4 py-2 bg-[#0066cc] hover:bg-[#0052a3] text-white rounded-lg text-sm font-medium"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-auto scrollbar-thin p-6">
              {step === 1 ? (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl bg-slate-50 border border-slate-200/80 px-4 py-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-slate-800">
                        Start from a ready-made sheet
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        A clean sample with every column already named the way LegionOne
                        matches them.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={downloadDemo}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 shrink-0"
                    >
                      <Download size={14} /> Download Demo CSV
                    </button>
                  </div>

                  <label className="flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/50 px-4 py-7 text-center cursor-pointer hover:border-slate-300 hover:bg-slate-50">
                    <Upload size={22} className="text-slate-400" />
                    <span className="text-sm font-medium text-slate-700">
                      Upload .csv / .tsv file
                    </span>
                    <span className="text-[11px] text-slate-400">
                      For .xlsx, open the workbook, copy the cells and paste them below.
                    </span>
                    <input
                      type="file"
                      accept=".csv,.tsv,text/csv,text/tab-separated-values"
                      onChange={handleFile}
                      className="sr-only"
                    />
                  </label>

                  <div>
                    <label
                      htmlFor={uid + "-paste"}
                      className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
                    >
                      Paste directly from Excel / Google Sheets
                    </label>
                    <textarea
                      id={uid + "-paste"}
                      rows={8}
                      value={rawText}
                      onChange={(event) => {
                        setRawText(event.target.value);
                        if (error) setError(null);
                      }}
                      placeholder={"Name\tPhone\tRevenue\nLam & Co.\t+852 9234 5678\t120000"}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
                    />
                    <p className="text-[11px] text-slate-400 mt-1">
                      Select the header row plus the data rows, copy (Ctrl/⌘ + C) and
                      paste here — tabs or commas both work.
                    </p>
                  </div>

                  {error ? <p className="text-sm text-rose-600">{error}</p> : null}
                </div>
              ) : null}

              {step === 2 ? (
                <div className="space-y-4">
                  <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2.5 text-xs text-slate-600 leading-relaxed">
                    <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-rose-100 text-rose-700 uppercase tracking-wide">
                      Required
                    </span>{" "}
                    fields must be mapped to create records.{" "}
                    <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-100 text-amber-700 uppercase tracking-wide">
                      Boss Metric
                    </span>{" "}
                    fields (e.g. Revenue / Spend / Salary) power Boss Overview &amp;
                    rankings — consider aligning a column in your Excel if missing.
                  </div>

                  <div className="rounded-xl border border-slate-200/80 overflow-hidden">
                    {fields.map((field) => {
                      const selected = mapping[field.key] ?? -1;
                      const sample = sampleFor(field.key);
                      return (
                        <div
                          key={field.key}
                          className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-4 px-4 py-3 border-b border-slate-100 last:border-b-0"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium text-slate-800">
                                {field.label}
                              </span>
                              {field.required ? (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-rose-100 text-rose-700 uppercase tracking-wide">
                                  Required
                                </span>
                              ) : null}
                              {field.bossMetric ? (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-100 text-amber-700 uppercase tracking-wide">
                                  Boss Metric
                                </span>
                              ) : null}
                            </div>
                            {field.helper ? (
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                {field.helper}
                              </p>
                            ) : null}
                          </div>
                          <div className="min-w-0">
                            <select
                              value={selected}
                              aria-label={"Source column for " + field.label}
                              onChange={(event) =>
                                setMapping((prev) => ({
                                  ...prev,
                                  [field.key]: Number(event.target.value),
                                }))
                              }
                              className={inputClass}
                            >
                              <option value={-1}>Skip (leave blank)</option>
                              {source.headers.map((header, index) => (
                                <option key={header + "-" + index} value={index}>
                                  {header || "Column " + (index + 1)}
                                </option>
                              ))}
                            </select>
                            <p className="text-[11px] text-slate-400 mt-1 truncate">
                              {sample ? "Sample: " + sample : "No sample value in row 1"}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {missingRequired.length > 0 ? (
                    <p className="text-xs text-rose-600">
                      Still required:{" "}
                      {missingRequired.map((field) => field.label).join(", ")}
                    </p>
                  ) : null}
                  {error ? <p className="text-sm text-rose-600">{error}</p> : null}
                </div>
              ) : null}

              {step === 3 ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-slate-700">
                      <span className="font-semibold tabular-nums">{source.rows.length}</span>{" "}
                      row{source.rows.length === 1 ? "" : "s"} detected · showing the first{" "}
                      {Math.min(5, source.rows.length)}
                    </p>
                    <p className="text-xs text-slate-400">
                      Matched by{" "}
                      {kind === "kol"
                        ? "normalised social handle"
                        : "lowercase name"}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 overflow-x-auto">
                    <table className="min-w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 text-left">
                          {mappedFields.map((field) => (
                            <th
                              key={field.key}
                              className="px-3 py-2 font-semibold text-slate-500 whitespace-nowrap"
                            >
                              {field.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {source.rows.slice(0, 5).map((row, rowIndex) => (
                          <tr key={rowIndex}>
                            {mappedFields.map((field) => {
                              const cell = readCell(row, field.key);
                              return (
                                <td
                                  key={field.key}
                                  className="px-3 py-2 text-slate-700 whitespace-nowrap max-w-[220px] truncate"
                                >
                                  {cell || <span className="text-slate-300">—</span>}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5">
                      If a record already exists
                    </p>
                    <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                      <button
                        type="button"
                        onClick={() => setDuplicatePolicy("skip")}
                        aria-pressed={duplicatePolicy === "skip"}
                        className={
                          "px-3 py-1.5 text-xs font-medium rounded-md transition-colors " +
                          (duplicatePolicy === "skip"
                            ? "bg-white text-slate-900 shadow-sm"
                            : "text-slate-500 hover:text-slate-700")
                        }
                      >
                        Skip existing
                      </button>
                      <button
                        type="button"
                        onClick={() => setDuplicatePolicy("update")}
                        aria-pressed={duplicatePolicy === "update"}
                        className={
                          "px-3 py-1.5 text-xs font-medium rounded-md transition-colors " +
                          (duplicatePolicy === "update"
                            ? "bg-white text-slate-900 shadow-sm"
                            : "text-slate-500 hover:text-slate-700")
                        }
                      >
                        Update existing
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1.5">
                      {duplicatePolicy === "skip"
                        ? "Rows whose name already exists are left untouched."
                        : "Rows whose name already exists are updated with the cells you mapped; blank cells keep the existing value."}
                    </p>
                  </div>

                  {error ? <p className="text-sm text-rose-600">{error}</p> : null}
                </div>
              ) : null}
            </div>

            <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-end gap-2 flex-shrink-0">
              {step === 1 ? (
                <>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => loadRaw(rawText)}
                    disabled={!rawText.trim()}
                    className="px-4 py-2 bg-[#0066cc] hover:bg-[#0052a3] text-white rounded-lg text-sm font-medium disabled:bg-slate-200 disabled:text-slate-400 disabled:hover:bg-slate-200"
                  >
                    Continue → Map Columns
                  </button>
                </>
              ) : null}

              {step === 2 ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setStep(1);
                    }}
                    className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setStep(3);
                    }}
                    disabled={missingRequired.length > 0}
                    className="px-4 py-2 bg-[#0066cc] hover:bg-[#0052a3] text-white rounded-lg text-sm font-medium disabled:bg-slate-200 disabled:text-slate-400 disabled:hover:bg-slate-200"
                  >
                    Preview &amp; Import
                  </button>
                </>
              ) : null}

              {step === 3 ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setStep(2);
                    }}
                    className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={runImport}
                    className="px-4 py-2 bg-[#0066cc] hover:bg-[#0052a3] text-white rounded-lg text-sm font-medium"
                  >
                    Import {source.rows.length} Row{source.rows.length === 1 ? "" : "s"}
                  </button>
                </>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default SmartImportDialog;
