import { formatHkd } from "@/utils/format";
import type {
  BrandedDocumentData,
  DocumentTypeTemplateConfig,
  WorkspaceDocumentProfile,
} from "@/types";

const digitsOnly = (raw?: string): string => (raw ?? "").replace(/[^0-9]/g, "");

/** wa.me deep link with an optional phone number and prefilled message. */
export const whatsAppShareUrl = (phone: string | undefined, message: string): string => {
  const digits = digitsOnly(phone);
  const encoded = encodeURIComponent(message);
  return digits
    ? "https://wa.me/" + digits + "?text=" + encoded
    : "https://wa.me/?text=" + encoded;
};

const kindFallbackTitle = (data: BrandedDocumentData): string => {
  if (data.kind === "quotation") return "Quotation";
  if (data.kind === "invoice") return "Invoice";
  return "Receipt";
};

const bankLines = (profile: WorkspaceDocumentProfile): string[] => {
  const lines: string[] = [];
  if (profile.bankName?.trim()) lines.push("Bank: " + profile.bankName.trim());
  if (profile.accountName?.trim()) lines.push("Account Name: " + profile.accountName.trim());
  if (profile.accountNumber?.trim()) {
    lines.push("Account No.: " + profile.accountNumber.trim());
  }
  if (profile.fpsId?.trim()) lines.push("FPS ID: " + profile.fpsId.trim());
  return lines;
};

/**
 * Builds the client-facing WhatsApp summary. It carries totals, custom fields
 * and bank/FPS details — never internal cost or margin.
 */
export const buildBrandedWhatsAppMessage = (input: {
  profile: WorkspaceDocumentProfile;
  template: DocumentTypeTemplateConfig;
  data: BrandedDocumentData;
}): string => {
  const { profile, template, data } = input;
  const lines: string[] = [];
  const title = template.title.trim() || kindFallbackTitle(data);
  lines.push((title + " " + data.referenceNo).trim());
  if (profile.companyName?.trim()) lines.push(profile.companyName.trim());
  lines.push("Client: " + data.clientName);
  if (data.issueDate) lines.push("Issue Date: " + data.issueDate);
  if (data.dueDate) lines.push("Due Date: " + data.dueDate);
  lines.push("Total: " + formatHkd(data.totalHkd));
  for (const field of template.customFields) {
    const value = (data.customValues[field.id] ?? field.defaultValue ?? "").trim();
    if (field.label.trim() && value) lines.push(field.label.trim() + ": " + value);
  }
  if (data.paid) {
    lines.push(
      data.paidDate
        ? "Status: PAID / 已付款 (" + data.paidDate + ")"
        : "Status: PAID / 已付款",
    );
  }
  const bank = bankLines(profile);
  if (bank.length > 0) {
    lines.push("", "Payment details / 收款資料");
    lines.push(...bank);
  }
  if (template.noteLine?.trim()) lines.push("", template.noteLine.trim());
  return lines.join("\n");
};
