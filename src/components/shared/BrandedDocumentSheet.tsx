import { useEffect, useRef, useState } from "react";
import { formatDay, formatHkd } from "@/utils/format";
import type {
  BrandedDocumentData,
  DocumentBlock,
  DocumentTypeTemplateConfig,
  WorkspaceDocumentProfile,
} from "@/types";

interface BrandedDocumentSheetProps {
  profile: WorkspaceDocumentProfile;
  template: DocumentTypeTemplateConfig;
  data: BrandedDocumentData;
}

interface BrandedDocumentPreviewProps extends BrandedDocumentSheetProps {
  className?: string;
}

const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;

const accentOf = (profile: WorkspaceDocumentProfile): string => {
  const value = profile.accentColor?.trim() ?? "";
  return HEX_PATTERN.test(value) ? value : "#0f172a";
};

const formattedDate = (iso?: string): string => {
  if (!iso) return "";
  const formatted = formatDay(iso);
  return formatted === "—" ? iso : formatted;
};

const SectionHeading = ({
  children,
  accent,
}: {
  children: string;
  accent: string;
}) => (
  <h2
    className="text-[10px] font-bold uppercase tracking-[0.18em]"
    style={{ color: accent }}
  >
    {children}
  </h2>
);

/**
 * Pure presentational A4 renderer for every client-facing document.
 *
 * Blocks are rendered strictly in template.blocks order (visible only). It has
 * no access to internal cost or margin — client-facing sheets can never leak
 * them.
 */
const BrandedDocumentSheet = ({
  profile,
  template,
  data,
}: BrandedDocumentSheetProps) => {
  const accent = accentOf(profile);
  const companyName = profile.companyName?.trim() || "Your Company";
  const logo = profile.logoDataUrl ? (
    <img
      src={profile.logoDataUrl}
      alt="Company logo"
      className="max-h-16 max-w-[170px] object-contain"
    />
  ) : null;

  const companyDetails: string[] = [];
  if (profile.address?.trim()) companyDetails.push(profile.address.trim());
  const contactLine = [profile.phone?.trim(), profile.email?.trim()]
    .filter((value): value is string => Boolean(value))
    .join(" · ");
  if (contactLine) companyDetails.push(contactLine);
  if (profile.website?.trim()) companyDetails.push(profile.website.trim());
  if (profile.brNo?.trim()) companyDetails.push("BR No. " + profile.brNo.trim());

  const detailsBlock = (light = false) =>
    companyDetails.length > 0 ? (
      <div
        className={
          "space-y-0.5 text-[10px] leading-snug break-words " +
          (light ? "text-white/85" : "text-slate-600")
        }
      >
        {companyDetails.map((line, index) => (
          <p key={index} className="whitespace-pre-line">
            {line}
          </p>
        ))}
      </div>
    ) : null;

  const dateItems: { label: string; value: string }[] = [];
  if (data.issueDate) {
    dateItems.push({ label: "Issue Date / 發出日期", value: formattedDate(data.issueDate) });
  }
  if (data.dueDate) {
    dateItems.push({ label: "Due Date / 到期日", value: formattedDate(data.dueDate) });
  }

  const renderHeader = () => {
    if (template.headerStyle === "banner") {
      return (
        <div className="-mx-[14mm] -mt-[14mm] mb-4">
          <div className="px-[14mm] py-6 text-white" style={{ backgroundColor: accent }}>
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 items-start gap-3">
                {profile.logoDataUrl ? (
                  <img
                    src={profile.logoDataUrl}
                    alt="Company logo"
                    className="max-h-14 max-w-[140px] rounded bg-white object-contain p-1"
                  />
                ) : null}
                <div className="min-w-0">
                  <p className="text-lg font-bold leading-tight break-words">{companyName}</p>
                  <div className="mt-1">{detailsBlock(true)}</div>
                </div>
              </div>
              <h1 className="shrink-0 text-right text-2xl font-extrabold tracking-wide break-words">
                {template.title}
              </h1>
            </div>
          </div>
          <div className="flex flex-wrap gap-x-7 gap-y-1 border-b border-slate-200 bg-slate-50 px-[14mm] py-2.5 text-[11px]">
            <span>
              <span className="text-slate-400">Ref No. / 文件編號: </span>
              <strong className="font-semibold text-slate-900">{data.referenceNo}</strong>
            </span>
            {dateItems.map((item) => (
              <span key={item.label}>
                <span className="text-slate-400">{item.label}: </span>
                <span className="font-medium text-slate-800">{item.value}</span>
              </span>
            ))}
          </div>
        </div>
      );
    }

    if (template.headerStyle === "centered") {
      return (
        <div
          className="flex flex-col items-center pb-4 text-center"
          style={{ borderBottom: "2px solid " + accent }}
        >
          {logo ? <div className="mb-2">{logo}</div> : null}
          <p className="text-lg font-bold leading-tight break-words">{companyName}</p>
          {companyDetails.length > 0 ? (
            <div className="mt-1 flex flex-col items-center gap-0.5 text-[10px] leading-snug text-slate-600">
              {companyDetails.map((line, index) => (
                <p key={index} className="whitespace-pre-line">
                  {line}
                </p>
              ))}
            </div>
          ) : null}
          <h1
            className="mt-3 text-2xl font-extrabold tracking-wide break-words"
            style={{ color: accent }}
          >
            {template.title}
          </h1>
          <div className="mt-1.5 flex flex-wrap justify-center gap-x-5 gap-y-1 text-[11px] text-slate-600">
            <span>
              <span className="text-slate-400">Ref No. / 文件編號: </span>
              <strong className="font-semibold text-slate-900">{data.referenceNo}</strong>
            </span>
            {dateItems.map((item) => (
              <span key={item.label}>
                <span className="text-slate-400">{item.label}: </span>
                <span className="font-medium text-slate-800">{item.value}</span>
              </span>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div
        className="flex items-start justify-between gap-6 pb-4"
        style={{ borderBottom: "2px solid " + accent }}
      >
        <div className="min-w-0">
          {logo ? <div className="mb-2">{logo}</div> : null}
          <p className="text-lg font-bold leading-tight break-words">{companyName}</p>
          <div className="mt-1">{detailsBlock()}</div>
        </div>
        <div className="min-w-0 shrink-0 text-right">
          <h1
            className="text-2xl font-extrabold tracking-wide break-words"
            style={{ color: accent }}
          >
            {template.title}
          </h1>
          <div className="mt-2 space-y-0.5 text-[11px]">
            <p>
              <span className="text-slate-400">Ref No. / 文件編號: </span>
              <strong className="font-semibold text-slate-900 break-all">{data.referenceNo}</strong>
            </p>
            {dateItems.map((item) => (
              <p key={item.label}>
                <span className="text-slate-400">{item.label}: </span>
                <span className="font-medium text-slate-800">{item.value}</span>
              </p>
            ))}
          </div>
        </div>
      </div>
    );
  };

  const renderBillTo = () => (
    <section>
      <SectionHeading accent={accent}>Bill To / 客戶</SectionHeading>
      <div className="mt-1.5 space-y-0.5">
        <p className="text-base font-bold text-slate-900 break-words">{data.clientName}</p>
        {data.clientContact ? (
          <p className="text-xs font-medium text-slate-700 break-words">
            Attn: {data.clientContact}
          </p>
        ) : null}
        {data.clientPhone || data.clientEmail ? (
          <p className="text-[11px] text-slate-600 break-words">
            {[data.clientPhone, data.clientEmail].filter(Boolean).join(" · ")}
          </p>
        ) : null}
        {data.clientAddress ? (
          <p className="whitespace-pre-line text-[11px] text-slate-600 break-words">
            {data.clientAddress}
          </p>
        ) : null}
      </div>
    </section>
  );

  const renderCustomFields = () => {
    const rows = template.customFields
      .map((field) => ({
        id: field.id,
        label: field.label.trim(),
        value: (data.customValues[field.id] ?? field.defaultValue ?? "").trim(),
      }))
      .filter((row) => row.label.length > 0 && row.value.length > 0);
    if (rows.length === 0) return null;
    return (
      <section>
        <SectionHeading accent={accent}>Document Details / 文件資料</SectionHeading>
        <div className="mt-1.5 grid grid-cols-2 gap-x-6 gap-y-2">
          {rows.map((row) => (
            <div key={row.id} className="min-w-0 border-b border-slate-200/70 pb-1.5">
              <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-400 break-words">
                {row.label}
              </p>
              <p className="mt-0.5 whitespace-pre-line text-xs font-medium text-slate-800 break-words">
                {row.value}
              </p>
            </div>
          ))}
        </div>
      </section>
    );
  };

  const renderLineItems = () => (
    <section>
      <table className="w-full table-fixed border-collapse text-left text-xs">
        <thead>
          <tr style={{ backgroundColor: accent, color: "#ffffff" }}>
            <th className="w-[52%] px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider">
              Description
            </th>
            <th className="w-[10%] px-2.5 py-2 text-right text-[10px] font-semibold uppercase tracking-wider">
              Qty
            </th>
            <th className="w-[19%] px-2.5 py-2 text-right text-[10px] font-semibold uppercase tracking-wider">
              Unit Price (HKD)
            </th>
            <th className="w-[19%] px-2.5 py-2 text-right text-[10px] font-semibold uppercase tracking-wider">
              Amount (HKD)
            </th>
          </tr>
        </thead>
        <tbody>
          {data.lineItems.length === 0 ? (
            <tr>
              <td colSpan={4} className="px-2.5 py-3 text-center text-slate-400">
                No line items
              </td>
            </tr>
          ) : (
            data.lineItems.map((line, index) => {
              const amount = line.amountHkd ?? line.quantity * line.unitPriceHkd;
              return (
                <tr key={index} className="border-b border-slate-200/70 align-top">
                  <td className="px-2.5 py-2.5">
                    <p className="font-medium text-slate-900 break-words">{line.name}</p>
                    {line.description ? (
                      <p className="mt-0.5 whitespace-pre-line text-[10px] text-slate-500 break-words">
                        {line.description}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-2.5 py-2.5 text-right whitespace-nowrap tabular-nums text-slate-700">
                    {line.quantity}
                  </td>
                  <td className="px-2.5 py-2.5 text-right whitespace-nowrap tabular-nums text-slate-700">
                    {formatHkd(line.unitPriceHkd)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right whitespace-nowrap tabular-nums font-semibold text-slate-900">
                    {formatHkd(amount)}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </section>
  );

  const renderTotals = () => (
    <section className="flex justify-end">
      <div className="w-full max-w-[280px] border-t-2 pt-2" style={{ borderColor: accent }}>
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-[11px] font-bold uppercase tracking-widest text-slate-500">
            TOTAL HK$ / 總計
          </span>
          <span className="text-xl font-extrabold tabular-nums text-slate-900">
            {formatHkd(data.totalHkd)}
          </span>
        </div>
      </div>
    </section>
  );

  const renderBankDetails = () => {
    const rows: { label: string; value: string }[] = [];
    if (profile.bankName?.trim()) rows.push({ label: "Bank Name / 銀行", value: profile.bankName.trim() });
    if (profile.accountName?.trim()) rows.push({ label: "Account Name / 戶名", value: profile.accountName.trim() });
    if (profile.accountNumber?.trim()) rows.push({ label: "Account Number / 戶口號碼", value: profile.accountNumber.trim() });
    if (profile.fpsId?.trim()) rows.push({ label: "FPS ID / 轉數快", value: profile.fpsId.trim() });
    if (rows.length === 0) return null;
    return (
      <section>
        <SectionHeading accent={accent}>Payment Details / 收款資料</SectionHeading>
        <div className="mt-1.5 grid grid-cols-2 gap-x-6 gap-y-1.5">
          {rows.map((row) => (
            <div key={row.label} className="min-w-0">
              <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-400 break-words">
                {row.label}
              </p>
              <p className="text-xs font-medium text-slate-800 break-words">{row.value}</p>
            </div>
          ))}
        </div>
      </section>
    );
  };

  const renderPaidStamp = () => {
    if (data.paid === false) return null;
    const paidDate = data.paidDate ? formattedDate(data.paidDate) : "";
    return (
      <section className="flex justify-end py-1">
        <div
          className="inline-flex -rotate-3 flex-col items-center rounded-lg border-4 px-6 py-2.5 text-center"
          style={{ borderColor: accent, color: accent }}
        >
          <span className="text-xl font-extrabold tracking-[0.16em]">PAID / 已付款</span>
          {paidDate ? (
            <span className="mt-0.5 text-[10px] font-semibold tracking-wide">
              Paid Date / 付款日期: {paidDate}
            </span>
          ) : null}
        </div>
      </section>
    );
  };

  const renderTerms = () => {
    const terms = template.terms.replace(/\r\n/g, "\n").trim();
    const noteLine = template.noteLine?.trim() ?? "";
    if (!terms && !noteLine) return null;
    return (
      <section>
        <SectionHeading accent={accent}>Terms &amp; Conditions / 條款及細則</SectionHeading>
        {terms ? (
          <p className="mt-1.5 whitespace-pre-line text-[10px] leading-relaxed text-slate-700 break-words">
            {terms}
          </p>
        ) : null}
        {noteLine ? (
          <p className="mt-2 text-[10px] italic text-slate-500 break-words">{noteLine}</p>
        ) : null}
      </section>
    );
  };

  const renderSignature = () => (
    <section>
      <SectionHeading accent={accent}>Client Acceptance / 客戶確認</SectionHeading>
      <div
        className={
          "mt-2 grid gap-6 " + (profile.chopDataUrl ? "grid-cols-2" : "grid-cols-1")
        }
      >
        <div className="grid grid-cols-2 gap-x-5 gap-y-4">
          {["Name / 姓名", "Title / 職銜", "Signature / 簽署", "Date / 日期"].map((label) => (
            <div key={label} className="min-w-0">
              <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                {label}
              </p>
              <div className="mt-5 border-b border-slate-400" />
            </div>
          ))}
        </div>
        {profile.chopDataUrl ? (
          <div className="min-w-0">
            <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
              Company Chop / 公司蓋章
            </p>
            <img
              src={profile.chopDataUrl}
              alt="Company chop"
              className="mt-1 max-h-24 max-w-[150px] object-contain"
            />
          </div>
        ) : null}
      </div>
    </section>
  );

  const renderCustomText = (block: DocumentBlock) => {
    const label = block.label.trim();
    const content = (block.content ?? "").replace(/\r\n/g, "\n");
    if (!label && !content.trim()) return null;
    return (
      <section>
        {label ? <SectionHeading accent={accent}>{label}</SectionHeading> : null}
        {content.trim() ? (
          <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-700 break-words">
            {content}
          </p>
        ) : null}
      </section>
    );
  };

  const renderBlock = (block: DocumentBlock) => {
    switch (block.type) {
      case "header":
        return renderHeader();
      case "bill_to":
        return renderBillTo();
      case "custom_fields":
        return renderCustomFields();
      case "line_items":
        return renderLineItems();
      case "totals":
        return renderTotals();
      case "bank_details":
        return renderBankDetails();
      case "terms":
        return renderTerms();
      case "signature":
        return renderSignature();
      case "paid_stamp":
        return renderPaidStamp();
      case "custom_text":
        return renderCustomText(block);
      default:
        return null;
    }
  };

  return (
    <div
      className="branded-a4-print-root box-border min-h-[297mm] w-[210mm] bg-white p-[14mm] text-slate-900"
      style={{
        fontFamily:
          '"Noto Sans TC", "PingFang HK", "Microsoft JhengHei", system-ui, sans-serif',
      }}
    >
      {template.blocks
        .filter((block) => block.visible)
        .map((block) => {
          const content = renderBlock(block);
          if (content === null) return null;
          return (
            <div
              key={block.id}
              className={block.type === "header" ? "" : "mt-5 first:mt-0"}
            >
              {content}
            </div>
          );
        })}
    </div>
  );
};

/**
 * Scales the A4 sheet to fit its container width (live preview + modals) and
 * keeps the height in sync. Print CSS unwraps this scaling so the sheet always
 * prints at a true 210mm × 297mm.
 */
export const BrandedDocumentPreview = ({
  profile,
  template,
  data,
  className = "",
}: BrandedDocumentPreviewProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [boxWidth, setBoxWidth] = useState(794);
  const [boxHeight, setBoxHeight] = useState(1123);

  useEffect(() => {
    const container = containerRef.current;
    const sheet = sheetRef.current;
    if (!container || !sheet) return;

    const measure = () => {
      const containerWidth = container.clientWidth;
      const sheetWidth = sheet.offsetWidth;
      const sheetHeight = sheet.offsetHeight;
      if (containerWidth <= 0 || sheetWidth <= 0) return;
      const nextScale = Math.min(1, containerWidth / sheetWidth);
      setScale(nextScale);
      setBoxWidth(sheetWidth * nextScale);
      setBoxHeight(Math.max(1, sheetHeight * nextScale));
    };

    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    observer.observe(sheet);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={containerRef}
      className={"branded-doc-scale w-full min-w-0 overflow-hidden " + className}
    >
      <div
        className="branded-doc-scale-inner relative mx-auto"
        style={{ width: boxWidth, height: boxHeight }}
      >
        <div
          ref={sheetRef}
          className="branded-doc-sheet-transform absolute left-0 top-0 origin-top-left shadow-sm"
          style={{ transform: "scale(" + String(scale) + ")", width: "210mm" }}
        >
          <BrandedDocumentSheet profile={profile} template={template} data={data} />
        </div>
      </div>
    </div>
  );
};

export default BrandedDocumentSheet;
