import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FileUp,
  GripVertical,
  Loader2,
  Pencil,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { BrandedDocumentPreview } from "@/components/shared/BrandedDocumentSheet";
import {
  MAX_DROP_IN_BYTES,
  parseBusinessDocs,
  resolveDocMimeType,
} from "@/services/docImportApi";
import {
  applyDetectedTemplate,
  BRANDED_DOC_KINDS,
  DEFAULT_ACCENT_COLOR,
  DOCUMENT_BLOCK_LABELS,
  DOCUMENT_HEADER_STYLES,
  HEX_COLOR_PATTERN,
  MAX_DATA_URL_LENGTH,
  newDocumentId,
} from "@/utils/documentTemplates";
import type {
  BrandedDocKind,
  BrandedDocumentData,
  DocumentBlock,
  DocumentCustomField,
  DocumentTypeTemplateConfig,
  WorkspaceDocumentProfile,
} from "@/types";

type ProfileTextKey =
  | "companyName"
  | "address"
  | "phone"
  | "email"
  | "website"
  | "brNo"
  | "bankName"
  | "accountName"
  | "accountNumber"
  | "fpsId";

const inputClass =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 disabled:bg-slate-50 disabled:text-slate-500";

const KIND_LABELS: Record<BrandedDocKind, string> = {
  quotation: "Quotation",
  invoice: "Invoice",
  receipt: "Receipt",
};

const HEADER_STYLE_LABELS: Record<(typeof DOCUMENT_HEADER_STYLES)[number], string> = {
  split: "Split",
  centered: "Centered",
  banner: "Banner",
};

const ACCENT_SWATCHES = [
  { name: "Obsidian", value: "#0f172a", dotClass: "bg-[#0f172a]" },
  { name: "Action Blue", value: "#0066cc", dotClass: "bg-[#0066cc]" },
  { name: "Forest", value: "#065f46", dotClass: "bg-[#065f46]" },
  { name: "Slate", value: "#475569", dotClass: "bg-[#475569]" },
];

const PROFILE_FIELDS: {
  key: ProfileTextKey;
  label: string;
  placeholder: string;
  wide?: boolean;
}[] = [
  { key: "companyName", label: "Company Name", placeholder: "e.g. Migather Limited" },
  { key: "brNo", label: "BR No.", placeholder: "e.g. 12345678" },
  { key: "phone", label: "Phone", placeholder: "+852 2345 6789" },
  { key: "email", label: "Email", placeholder: "hello@company.hk" },
  { key: "website", label: "Website", placeholder: "www.company.hk" },
  { key: "address", label: "Address", placeholder: "Unit 1, 2/F, …", wide: true },
  { key: "bankName", label: "Bank Name", placeholder: "e.g. HSBC" },
  { key: "accountName", label: "Account Name", placeholder: "Company bank account name" },
  { key: "accountNumber", label: "Account Number", placeholder: "e.g. 123-456789-001" },
  { key: "fpsId", label: "FPS ID", placeholder: "e.g. 1234567" },
];

const MAX_ASSET_PIXEL = 420;
const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

const readFileAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read this file."));
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read this file."));
    };
    reader.readAsDataURL(file);
  });

const loadImageElement = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not read this image."));
    image.src = src;
  });

/** Resizes a logo/chop image on canvas to <= 420px and a <= 60 KB data URL. */
const compressImageToDataUrl = async (file: File): Promise<string> => {
  const source = await readFileAsDataUrl(file);
  const image = await loadImageElement(source);
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    throw new Error("Could not read this image.");
  }
  let scale = Math.min(1, MAX_ASSET_PIXEL / Math.max(naturalWidth, naturalHeight));

  for (let attempt = 0; attempt < 7; attempt += 1) {
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser could not resize this image.");
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);

    const png = canvas.toDataURL("image/png");
    if (png.length > 0 && png.length <= MAX_DATA_URL_LENGTH) return png;

    for (const quality of [0.9, 0.8, 0.7, 0.6]) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      const jpeg = canvas.toDataURL("image/jpeg", quality);
      if (jpeg.length > 0 && jpeg.length <= MAX_DATA_URL_LENGTH) return jpeg;
    }
    scale *= 0.75;
  }
  throw new Error("Image is too large — use a simpler logo under 60 KB.");
};

const addDaysIso = (days: number): string => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  multiline?: boolean;
  rows?: number;
  className?: string;
}

const TextField = ({
  id,
  label,
  value,
  onChange,
  placeholder,
  disabled,
  multiline,
  rows = 2,
  className = "",
}: TextFieldProps) => (
  <div className={"min-w-0 " + className}>
    <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-600">
      {label}
    </label>
    {multiline ? (
      <textarea
        id={id}
        rows={rows}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={inputClass + " resize-y"}
      />
    ) : (
      <input
        id={id}
        type="text"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={inputClass}
      />
    )}
  </div>
);

interface AssetUploaderProps {
  id: string;
  label: string;
  hint: string;
  value?: string;
  onChange: (next: string | undefined) => void;
  onError: (message: string | null) => void;
  disabled: boolean;
}

const AssetUploader = ({
  id,
  label,
  hint,
  value,
  onChange,
  onError,
  disabled,
}: AssetUploaderProps) => {
  const [busy, setBusy] = useState(false);
  const inputId = id + "-input";

  const handleFile = async (file: File) => {
    onError(null);
    const typeAllowed =
      file.type === ""
        ? /\.(png|jpe?g|webp)$/i.test(file.name)
        : ALLOWED_IMAGE_TYPES.includes(file.type);
    if (!typeAllowed) {
      onError(label + ": use a PNG, JPG or WebP image.");
      return;
    }
    if (file.size === 0) {
      onError(label + ": the file is empty.");
      return;
    }
    if (file.size > MAX_DROP_IN_BYTES) {
      onError(label + ": the image is larger than 5 MB.");
      return;
    }
    setBusy(true);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      if (dataUrl.length > MAX_DATA_URL_LENGTH) {
        throw new Error("Image is too large — use a simpler logo under 60 KB.");
      }
      onChange(dataUrl);
    } catch (error) {
      onError(label + ": " + (error instanceof Error ? error.message : "Could not process this image."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">{label}</p>
      <p className="mt-0.5 text-[11px] text-slate-400">{hint}</p>
      <div className="mt-2.5 flex items-center gap-3">
        {value ? (
          <img
            src={value}
            alt={label + " preview"}
            className="h-16 w-24 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-1"
          />
        ) : (
          <div className="flex h-16 w-24 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white text-[10px] text-slate-400">
            No image
          </div>
        )}
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <input
            id={inputId}
            type="file"
            aria-label={"Upload " + label}
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            disabled={disabled || busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void handleFile(file);
            }}
          />
          <label
            htmlFor={inputId}
            className={
              "inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400 " +
              (disabled || busy ? "pointer-events-none opacity-50" : "cursor-pointer")
            }
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
            {busy ? "Resizing…" : value ? "Replace" : "Upload"}
          </label>
          {value ? (
            <button
              type="button"
              disabled={disabled || busy}
              onClick={() => {
                onError(null);
                onChange(undefined);
              }}
              className="inline-flex items-center gap-1 rounded-lg px-1 py-0.5 text-[11px] font-medium text-slate-400 hover:text-rose-600 disabled:opacity-40"
            >
              <Trash2 size={12} /> Remove
            </button>
          ) : null}
        </div>
      </div>
      <p className="mt-2 text-[10px] text-slate-400">
        Canvas-resized to max 420px · PNG, JPG or WebP · ≤ 60 KB data URL.
      </p>
    </div>
  );
};

interface BlockBuilderProps {
  template: DocumentTypeTemplateConfig;
  disabled: boolean;
  onTemplateChange: (
    updater: (template: DocumentTypeTemplateConfig) => DocumentTypeTemplateConfig,
  ) => void;
}

const BlockBuilder = ({ template, disabled, onTemplateChange }: BlockBuilderProps) => {
  const uid = useId();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{
    index: number;
    edge: "top" | "bottom";
  } | null>(null);

  const blocks = template.blocks;

  const updateBlock = (blockId: string, patch: Partial<DocumentBlock>) => {
    onTemplateChange((current) => ({
      ...current,
      blocks: current.blocks.map((block) =>
        block.id === blockId ? { ...block, ...patch } : block,
      ),
    }));
  };

  const moveBlock = (from: number, to: number) => {
    if (
      from === to ||
      from < 0 ||
      to < 0 ||
      from >= blocks.length ||
      to >= blocks.length
    ) {
      return;
    }
    onTemplateChange((current) => {
      const next = [...current.blocks];
      const [moved] = next.splice(from, 1);
      if (!moved) return current;
      next.splice(to, 0, moved);
      return { ...current, blocks: next };
    });
  };

  const removeBlock = (blockId: string) => {
    onTemplateChange((current) => ({
      ...current,
      blocks: current.blocks.filter(
        (block) => block.id !== blockId || block.type !== "custom_text",
      ),
    }));
  };

  const addCustomTextBlock = () => {
    onTemplateChange((current) => ({
      ...current,
      blocks: [
        ...current.blocks,
        {
          id: newDocumentId("block"),
          type: "custom_text",
          label: "Remarks",
          visible: true,
          content: "",
        },
      ],
    }));
  };

  const addCustomField = () => {
    onTemplateChange((current) => {
      const customFields = [
        ...current.customFields,
        {
          id: newDocumentId("field"),
          label: "Custom Field " + String(current.customFields.length + 1),
          defaultValue: "",
        },
      ];
      return { ...current, customFields };
    });
  };

  const updateCustomField = (fieldId: string, patch: Partial<DocumentCustomField>) => {
    onTemplateChange((current) => ({
      ...current,
      customFields: current.customFields.map((field) =>
        field.id === fieldId ? { ...field, ...patch } : field,
      ),
    }));
  };

  const removeCustomField = (fieldId: string) => {
    onTemplateChange((current) => ({
      ...current,
      customFields: current.customFields.filter((field) => field.id !== fieldId),
    }));
  };

  const computeEdge = (event: DragEvent<HTMLDivElement>): "top" | "bottom" => {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? "top" : "bottom";
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, index: number) => {
    if (disabled) {
      event.preventDefault();
      return;
    }
    setDragIndex(index);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(index));
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, index: number) => {
    if (disabled || dragIndex === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const edge = computeEdge(event);
    setDropIndicator((prev) =>
      prev && prev.index === index && prev.edge === edge ? prev : { index, edge },
    );
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, index: number) => {
    event.preventDefault();
    if (disabled || dragIndex === null) return;
    const edge = computeEdge(event);
    let target = edge === "top" ? index : index + 1;
    if (dragIndex < target) target -= 1;
    setDragIndex(null);
    setDropIndicator(null);
    if (target !== dragIndex) moveBlock(dragIndex, target);
  };

  const handleDragEnd = () => {
    setDragIndex(null);
    setDropIndicator(null);
  };

  return (
    <div className="space-y-2.5">
      {blocks.map((block, index) => {
        const displayLabel = block.label.trim() || DOCUMENT_BLOCK_LABELS[block.type];
        return (
          <div
            key={block.id}
            draggable={!disabled}
            onDragStart={(event) => handleDragStart(event, index)}
            onDragOver={(event) => handleDragOver(event, index)}
            onDrop={(event) => handleDrop(event, index)}
            onDragEnd={handleDragEnd}
            className={
              "relative rounded-lg border p-2.5 transition-colors " +
              (block.visible ? "border-slate-200 bg-white" : "border-slate-200 bg-slate-50") +
              (dragIndex === index ? " opacity-50" : "") +
              (dropIndicator?.index === index ? " border-[#0066cc]/60" : "") +
              (!disabled ? " cursor-grab active:cursor-grabbing" : "")
            }
          >
            {dropIndicator && dropIndicator.index === index && dropIndicator.edge === "top" ? (
              <div className="pointer-events-none absolute -top-[5px] left-0 right-0 z-10 h-1 rounded-full bg-[#0066cc]" />
            ) : null}

            <div className="flex items-start gap-2">
              <span className="mt-0.5 shrink-0 text-slate-300" aria-hidden="true">
                <GripVertical size={16} />
              </span>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="break-words text-sm font-semibold text-slate-800">
                    {displayLabel}
                  </span>
                  {block.type === "custom_text" ? (
                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                      Custom text
                    </span>
                  ) : null}
                  {!block.visible ? (
                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                      Hidden
                    </span>
                  ) : null}
                </div>

                {block.type === "custom_text" ? (
                  <div className="space-y-1.5">
                    <div>
                      <label
                        htmlFor={uid + "-block-label-" + block.id}
                        className="mb-0.5 block text-[10px] font-medium uppercase tracking-wider text-slate-400"
                      >
                        Heading
                      </label>
                      <input
                        id={uid + "-block-label-" + block.id}
                        type="text"
                        value={block.label}
                        disabled={disabled}
                        onChange={(event) => updateBlock(block.id, { label: event.target.value })}
                        placeholder="Remarks"
                        className={inputClass + " px-2.5 py-1.5 text-xs"}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={uid + "-block-content-" + block.id}
                        className="mb-0.5 block text-[10px] font-medium uppercase tracking-wider text-slate-400"
                      >
                        Body text
                      </label>
                      <textarea
                        id={uid + "-block-content-" + block.id}
                        rows={2}
                        value={block.content ?? ""}
                        disabled={disabled}
                        onChange={(event) => updateBlock(block.id, { content: event.target.value })}
                        placeholder="e.g. Warranty: 12 months parts & labour"
                        className={inputClass + " resize-y px-2.5 py-1.5 text-xs leading-relaxed"}
                      />
                    </div>
                  </div>
                ) : null}

                {block.type === "custom_fields" ? (
                  <div className="rounded-lg border border-slate-100 bg-slate-50/80 p-2">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Custom fields
                      </p>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={addCustomField}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-slate-400 disabled:opacity-50"
                      >
                        <Plus size={12} /> Add Custom Field
                      </button>
                    </div>
                    {template.customFields.length === 0 ? (
                      <p className="mt-1.5 text-[11px] text-slate-400">
                        No custom fields yet — add PO No., Job Description or Remarks.
                      </p>
                    ) : (
                      <div className="mt-2 space-y-1.5">
                        {template.customFields.map((field) => (
                          <div
                            key={field.id}
                            className="grid grid-cols-1 gap-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center"
                          >
                            <input
                              type="text"
                              aria-label="Field label"
                              value={field.label}
                              disabled={disabled}
                              onChange={(event) =>
                                updateCustomField(field.id, { label: event.target.value })
                              }
                              placeholder="Label (e.g. PO No.)"
                              className={inputClass + " px-2.5 py-1.5 text-xs"}
                            />
                            <input
                              type="text"
                              aria-label="Field default value"
                              value={field.defaultValue}
                              disabled={disabled}
                              onChange={(event) =>
                                updateCustomField(field.id, { defaultValue: event.target.value })
                              }
                              placeholder="Default value (optional)"
                              className={inputClass + " px-2.5 py-1.5 text-xs"}
                            />
                            <button
                              type="button"
                              disabled={disabled}
                              aria-label={"Remove field " + (field.label || "custom field")}
                              onClick={() => removeCustomField(field.id)}
                              className="justify-self-end rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              <div className="flex shrink-0 flex-col items-center gap-0.5">
                <button
                  type="button"
                  disabled={disabled || index === 0}
                  aria-label={"Move " + displayLabel + " up"}
                  onClick={() => moveBlock(index, index - 1)}
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 disabled:hover:bg-transparent"
                >
                  <ChevronUp size={15} />
                </button>
                <button
                  type="button"
                  disabled={disabled || index === blocks.length - 1}
                  aria-label={"Move " + displayLabel + " down"}
                  onClick={() => moveBlock(index, index + 1)}
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 disabled:hover:bg-transparent"
                >
                  <ChevronDown size={15} />
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={(block.visible ? "Hide " : "Show ") + displayLabel}
                  aria-pressed={block.visible}
                  title={block.visible ? "Shown on document" : "Hidden from document"}
                  onClick={() => updateBlock(block.id, { visible: !block.visible })}
                  className={
                    "rounded-md p-1 hover:bg-slate-100 disabled:opacity-40 " +
                    (block.visible ? "text-slate-600" : "text-slate-300")
                  }
                >
                  {block.visible ? <Eye size={15} /> : <EyeOff size={15} />}
                </button>
                {block.type === "custom_text" ? (
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={"Delete " + displayLabel}
                    onClick={() => removeBlock(block.id)}
                    className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                  >
                    <Trash2 size={15} />
                  </button>
                ) : null}
              </div>
            </div>

            {dropIndicator && dropIndicator.index === index && dropIndicator.edge === "bottom" ? (
              <div className="pointer-events-none absolute -bottom-[5px] left-0 right-0 z-10 h-1 rounded-full bg-[#0066cc]" />
            ) : null}
          </div>
        );
      })}

      <button
        type="button"
        disabled={disabled}
        onClick={addCustomTextBlock}
        className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-xs font-medium text-slate-600 hover:border-[#0066cc] hover:text-[#0066cc] disabled:opacity-50"
      >
        <Plus size={13} /> Add Custom Text Block
      </button>
    </div>
  );
};

/**
 * Settings Document Template Studio (M10B).
 *
 * Auto-generates a branded template from one old document, then lets the
 * founder drag blocks, toggle visibility, add custom text/fields and watch
 * the live A4 preview. Client documents never render cost or margin.
 */
const DocumentTemplateCard = () => {
  const uid = useId();
  const {
    mode,
    activeRole,
    activeWorkspaceId,
    documentProfile,
    updateDocumentProfile,
  } = useAuth();

  const canEdit = mode === "local" || activeRole === "owner" || activeRole === "admin";

  const [draft, setDraft] = useState<WorkspaceDocumentProfile>(() => documentProfile);
  const [activeKind, setActiveKind] = useState<BrandedDocKind>("quotation");
  const [mobileView, setMobileView] = useState<"edit" | "preview">("edit");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [autoGenBanner, setAutoGenBanner] = useState<string | null>(null);
  const [assetError, setAssetError] = useState<string | null>(null);
  const lastProfileRef = useRef<WorkspaceDocumentProfile>(documentProfile);

  useEffect(() => {
    if (lastProfileRef.current === documentProfile) return;
    lastProfileRef.current = documentProfile;
    setDraft(documentProfile);
  }, [documentProfile]);

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(documentProfile),
    [draft, documentProfile],
  );

  const activeTemplate = draft.templates[activeKind];

  const updateActiveTemplate = (
    updater: (template: DocumentTypeTemplateConfig) => DocumentTypeTemplateConfig,
  ) => {
    setDraft((prev) => {
      const nextTemplates: Record<BrandedDocKind, DocumentTypeTemplateConfig> = {
        ...prev.templates,
      };
      nextTemplates[activeKind] = updater(prev.templates[activeKind]);
      return { ...prev, templates: nextTemplates };
    });
  };

  const updateProfileField = (key: ProfileTextKey, value: string) => {
    const patch: Partial<Record<ProfileTextKey, string>> = {};
    patch[key] = value;
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const accentDraft = draft.accentColor ?? DEFAULT_ACCENT_COLOR;
  const accentTrimmed = accentDraft.trim();
  const accentValid = HEX_COLOR_PATTERN.test(accentTrimmed);
  const colorPickerValue = accentValid ? accentTrimmed.toLowerCase() : DEFAULT_ACCENT_COLOR;

  const handleSave = async () => {
    if (!canEdit || saving) return;
    setSaveError(null);
    setSaved(false);
    setSaving(true);
    try {
      const message = await updateDocumentProfile(draft);
      if (message) {
        setSaveError(message);
        return;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Could not save the template. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const runAutoGenerate = async (file: File) => {
    if (!canEdit) return;
    setGenError(null);
    setAutoGenBanner(null);
    const mime = resolveDocMimeType(file);
    if (!mime) {
      setGenError('"' + file.name + '" is not a PDF, JPG, PNG or WebP file.');
      return;
    }
    if (file.size === 0) {
      setGenError('"' + file.name + '" is empty.');
      return;
    }
    if (file.size > MAX_DROP_IN_BYTES) {
      setGenError('"' + file.name + '" is larger than 5 MB.');
      return;
    }
    const targetKind = activeKind;
    setParsing(true);
    try {
      const result = await parseBusinessDocs([file], activeWorkspaceId);
      if (!result.ok || !result.data) {
        setGenError(result.error ?? "Could not read the document right now. Please try again.");
        return;
      }
      const detected = result.data.companyProfile;
      if (!detected) {
        setGenError(
          "The document was read, but no company or template details were detected. Try a clearer scan.",
        );
        return;
      }
      setDraft((prev) => applyDetectedTemplate(prev, targetKind, detected));

      const parts: string[] = [];
      const hasCompanyDetails = [
        detected.brandName,
        detected.address,
        detected.phone,
        detected.email,
        detected.bankName,
        detected.accountName,
        detected.accountRef,
      ].some((value) => typeof value === "string" && value.trim().length > 0);
      if (hasCompanyDetails) parts.push("company & bank details");
      const accent = typeof detected.accentColor === "string" ? detected.accentColor.trim() : "";
      if (accent && HEX_COLOR_PATTERN.test(accent)) parts.push("accent color");
      if (detected.headerStyle) parts.push("header style");
      const orderedCount = new Set(
        (detected.detectedBlocks ?? []).filter((type) => type !== "custom_text"),
      ).size;
      if (orderedCount > 0) parts.push(String(orderedCount) + " blocks ordered");
      if (typeof detected.terms === "string" && detected.terms.trim().length > 0) {
        parts.push("terms");
      }
      const suggestedCount = (detected.suggestedCustomFields ?? []).filter((field) =>
        typeof field.label === "string" && field.label.trim().length > 0
      ).length;
      if (suggestedCount > 0) {
        parts.push(String(suggestedCount) + " custom field" + (suggestedCount === 1 ? "" : "s"));
      }
      const detail = parts.length > 0 ? parts.join(", ") : "template details";
      setAutoGenBanner(
        "Auto-generated from " +
          file.name +
          ": " +
          detail +
          " — review and click Save Template.",
      );
    } catch {
      setGenError("Could not read the document right now. Please try again.");
    } finally {
      setParsing(false);
    }
  };

  const handleAutoGenInput = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void runAutoGenerate(file);
  };

  const handleAutoGenDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!canEdit || parsing) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!dragActive) setDragActive(true);
  };

  const handleAutoGenDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragActive(false);
  };

  const handleAutoGenDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (!canEdit || parsing) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void runAutoGenerate(file);
  };

  const previewData = useMemo<BrandedDocumentData>(() => {
    const today = new Date().toISOString().slice(0, 10);
    const prefix = activeTemplate.prefix.trim() || "DOC-";
    const lines = [
      {
        name: "Brand Campaign Management",
        description: "Strategy, creative direction & monthly reporting",
        quantity: 1,
        unitPriceHkd: 18000,
      },
      {
        name: "KOL Seeding — 20 Creators",
        description: "Product seeding, content brief & delivery",
        quantity: 20,
        unitPriceHkd: 450,
      },
    ];
    const totalHkd = lines.reduce((sum, line) => sum + line.quantity * line.unitPriceHkd, 0);
    return {
      kind: activeKind,
      referenceNo: prefix + "001",
      issueDate: today,
      dueDate: activeKind === "receipt" ? undefined : addDaysIso(activeKind === "quotation" ? 30 : 14),
      clientName: "Sample Client Ltd.",
      clientContact: "Chan Tai Man",
      clientPhone: "+852 9123 4567",
      clientEmail: "client@example.com",
      clientAddress: "Unit 1203, 12/F, Sample Tower, 88 Queen's Road Central, Hong Kong",
      lineItems: lines,
      totalHkd,
      paid: activeKind === "receipt",
      paidDate: activeKind === "receipt" ? today : undefined,
      customValues: {},
    };
  }, [activeKind, activeTemplate.prefix]);

  return (
    <div id="document-templates" className="scroll-mt-24 space-y-4">
      <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-slate-900">Document Template Studio</h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Auto-generate a branded template from one old document, then drag blocks to shape your
              Quotation, Invoice and Receipt A4 layouts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 xl:hidden">
              <button
                type="button"
                aria-pressed={mobileView === "edit"}
                onClick={() => setMobileView("edit")}
                className={
                  "inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium " +
                  (mobileView === "edit"
                    ? "bg-[#0066cc] text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900")
                }
              >
                <Pencil size={13} /> Edit
              </button>
              <button
                type="button"
                aria-pressed={mobileView === "preview"}
                onClick={() => setMobileView("preview")}
                className={
                  "inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium " +
                  (mobileView === "preview"
                    ? "bg-[#0066cc] text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900")
                }
              >
                <Eye size={13} /> Preview A4
              </button>
            </div>
            {canEdit && dirty ? (
              <span className="text-xs font-medium text-amber-600">Unsaved changes</span>
            ) : null}
            {saved ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <CheckCircle2 size={14} /> Template saved
              </span>
            ) : null}
            <button
              type="button"
              disabled={!canEdit || saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0066cc] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#0055ad] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              {saving ? "Saving…" : "Save Template"}
            </button>
          </div>
        </div>

        {!canEdit ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
            <ShieldAlert size={14} className="mt-0.5 shrink-0" />
            <p className="min-w-0">
              Read-only: only the workspace owner or an admin can edit document templates. You can
              preview the saved template and print client documents.
            </p>
          </div>
        ) : null}

        {saveError ? (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700"
          >
            <AlertCircle size={14} className="mt-0.5 shrink-0" />
            <p className="min-w-0 break-words">{saveError}</p>
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,520px)]">
        <div
          className={
            "min-w-0 space-y-4 " + (mobileView === "preview" ? "hidden xl:block" : "")
          }
        >
          <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 rounded-lg bg-[#0066cc]/10 p-2 text-[#0066cc]">
                <Sparkles size={16} />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900">
                  Auto-generate from old document
                </h3>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                  Drop one existing Quotation, Invoice or Receipt (PDF, JPG, PNG or WebP, max 5 MB).
                  AI fills your company &amp; bank details, accent colour, header style, verbatim
                  terms, block order and custom fields into the active{" "}
                  <span className="font-semibold text-slate-700">{KIND_LABELS[activeKind]}</span>{" "}
                  template.
                </p>
              </div>
            </div>

            <div
              onDragOver={handleAutoGenDragOver}
              onDragLeave={handleAutoGenDragLeave}
              onDrop={handleAutoGenDrop}
              className={
                "mt-3 rounded-xl border-2 border-dashed px-3 py-4 transition-colors sm:px-4 " +
                (dragActive
                  ? "border-[#0066cc] bg-[#0066cc]/5"
                  : "border-slate-200 bg-slate-50/70") +
                (!canEdit ? " opacity-60" : "")
              }
            >
              <input
                id={uid + "-autogen"}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={!canEdit || parsing}
                onChange={handleAutoGenInput}
              />
              <div className="flex flex-col items-center gap-2 text-center sm:flex-row sm:text-left">
                {parsing ? (
                  <Loader2 size={18} className="shrink-0 animate-spin text-[#0066cc]" />
                ) : (
                  <Upload size={18} className="shrink-0 text-slate-400" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-700">
                    {parsing
                      ? "Reading document & generating template…"
                      : dragActive
                        ? "Drop the document to auto-generate"
                        : "Drag & drop your old document here"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    PDF, JPG, PNG or WebP · max 5 MB · one file
                  </p>
                </div>
                <label
                  htmlFor={uid + "-autogen"}
                  className={
                    "inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400 " +
                    (!canEdit || parsing ? "pointer-events-none opacity-50" : "cursor-pointer")
                  }
                >
                  <FileUp size={13} />
                  {parsing ? "Reading…" : "Choose file"}
                </label>
              </div>
            </div>

            {genError ? (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700"
              >
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                <p className="min-w-0 break-words">{genError}</p>
              </div>
            ) : null}

            {autoGenBanner ? (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">
                <Sparkles size={14} className="mt-0.5 shrink-0" />
                <p className="min-w-0 break-words">{autoGenBanner}</p>
              </div>
            ) : null}
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5">
            <h3 className="text-sm font-semibold text-slate-900">
              Branding, accent colour &amp; logo / chop
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Shown on every client-facing A4 document and rendered into printed PDFs.
            </p>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {PROFILE_FIELDS.map((field) => (
                <TextField
                  key={field.key}
                  id={uid + "-pf-" + field.key}
                  label={field.label}
                  value={draft[field.key] ?? ""}
                  onChange={(value) => updateProfileField(field.key, value)}
                  placeholder={field.placeholder}
                  disabled={!canEdit}
                  multiline={field.key === "address"}
                  className={field.wide ? "sm:col-span-2" : ""}
                />
              ))}
            </div>

            <div className="mt-4 rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
                Accent Color
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="color"
                  aria-label="Accent color picker"
                  value={colorPickerValue}
                  disabled={!canEdit}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, accentColor: event.target.value }))
                  }
                  className="h-9 w-12 cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5 disabled:cursor-not-allowed disabled:opacity-50"
                />
                <input
                  type="text"
                  aria-label="Accent color hex"
                  value={accentDraft}
                  maxLength={7}
                  disabled={!canEdit}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, accentColor: event.target.value }))
                  }
                  placeholder="#0f172a"
                  className={inputClass + " w-28 font-mono"}
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  {ACCENT_SWATCHES.map((swatch) => {
                    const active = accentTrimmed.toLowerCase() === swatch.value;
                    return (
                      <button
                        key={swatch.value}
                        type="button"
                        disabled={!canEdit}
                        aria-label={"Use " + swatch.name + " accent"}
                        aria-pressed={active}
                        onClick={() =>
                          setDraft((prev) => ({ ...prev, accentColor: swatch.value }))
                        }
                        className={
                          "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-50 " +
                          (active
                            ? "border-[#0066cc] bg-[#0066cc]/5 text-[#0066cc]"
                            : "border-slate-200 bg-white text-slate-600 hover:border-slate-400")
                        }
                      >
                        <span className={"h-3.5 w-3.5 rounded-full " + swatch.dotClass} />
                        {swatch.name}
                      </button>
                    );
                  })}
                </div>
              </div>
              <p
                className={
                  "mt-1.5 text-[11px] " + (accentValid ? "text-slate-400" : "text-amber-600")
                }
              >
                {accentValid
                  ? "Used for headers, table header bar, headings and the PAID stamp."
                  : "Use a 6-digit hex colour like #0f172a — invalid values fall back to Obsidian on save."}
              </p>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <AssetUploader
                id={uid + "-logo"}
                label="Company Logo"
                hint="Shown in the document header."
                value={draft.logoDataUrl}
                disabled={!canEdit}
                onChange={(next) =>
                  setDraft((prev) => {
                    const updated: WorkspaceDocumentProfile = { ...prev };
                    if (next) updated.logoDataUrl = next;
                    else delete updated.logoDataUrl;
                    return updated;
                  })
                }
                onError={setAssetError}
              />
              <AssetUploader
                id={uid + "-chop"}
                label="Company Chop"
                hint="Shown in the signature block."
                value={draft.chopDataUrl}
                disabled={!canEdit}
                onChange={(next) =>
                  setDraft((prev) => {
                    const updated: WorkspaceDocumentProfile = { ...prev };
                    if (next) updated.chopDataUrl = next;
                    else delete updated.chopDataUrl;
                    return updated;
                  })
                }
                onError={setAssetError}
              />
            </div>

            {assetError ? (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
              >
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                <p className="min-w-0 break-words">{assetError}</p>
              </div>
            ) : null}
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900">Template editor</h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Drag blocks to reorder, toggle visibility, and add custom text or fields.
                </p>
              </div>
              <div
                role="tablist"
                aria-label="Document type"
                className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5"
              >
                {BRANDED_DOC_KINDS.map((kind) => {
                  const active = kind === activeKind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveKind(kind)}
                      className={
                        "rounded-md px-3 py-1.5 text-xs font-medium transition-colors " +
                        (active
                          ? "bg-[#0066cc] text-white shadow-sm"
                          : "text-slate-600 hover:text-slate-900")
                      }
                    >
                      {KIND_LABELS[kind]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                id={uid + "-tpl-title"}
                label="Title (EN + ZH-HK)"
                value={activeTemplate.title}
                onChange={(value) =>
                  updateActiveTemplate((template) => ({ ...template, title: value }))
                }
                placeholder="QUOTATION 報價單"
                disabled={!canEdit}
              />
              <TextField
                id={uid + "-tpl-prefix"}
                label="Ref Prefix"
                value={activeTemplate.prefix}
                onChange={(value) =>
                  updateActiveTemplate((template) => ({ ...template, prefix: value }))
                }
                placeholder={
                  activeKind === "quotation"
                    ? "QM25-"
                    : activeKind === "invoice"
                      ? "INV-"
                      : "REC-"
                }
                disabled={!canEdit}
              />
              <TextField
                id={uid + "-tpl-note"}
                label="Note Line"
                value={activeTemplate.noteLine ?? ""}
                onChange={(value) =>
                  updateActiveTemplate((template) => ({ ...template, noteLine: value }))
                }
                placeholder="Valid for 30 days unless otherwise stated."
                disabled={!canEdit}
                className="sm:col-span-2"
              />
            </div>

            <div className="mt-4">
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600">
                Header Style
              </p>
              <div className="grid grid-cols-3 gap-2">
                {DOCUMENT_HEADER_STYLES.map((style) => {
                  const active = activeTemplate.headerStyle === style;
                  return (
                    <button
                      key={style}
                      type="button"
                      disabled={!canEdit}
                      aria-pressed={active}
                      onClick={() =>
                        updateActiveTemplate((template) => ({ ...template, headerStyle: style }))
                      }
                      className={
                        "rounded-lg border px-2 py-2 text-xs font-medium transition-colors disabled:opacity-50 " +
                        (active
                          ? "border-[#0066cc] bg-[#0066cc]/5 text-[#0066cc]"
                          : "border-slate-200 bg-white text-slate-600 hover:border-slate-400")
                      }
                    >
                      {HEADER_STYLE_LABELS[style]}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-400">
                Split = logo left / title right · Centered = stacked · Banner = full-width accent bar.
              </p>
            </div>

            <div className="mt-4">
              <label
                htmlFor={uid + "-tpl-terms"}
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-600"
              >
                Terms &amp; Conditions
              </label>
              <textarea
                id={uid + "-tpl-terms"}
                rows={5}
                value={activeTemplate.terms}
                disabled={!canEdit}
                onChange={(event) =>
                  updateActiveTemplate((template) => ({ ...template, terms: event.target.value }))
                }
                placeholder="1. All prices are quoted in HKD."
                className={inputClass + " resize-y leading-relaxed"}
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Rendered verbatim, preserving line breaks, by the Terms block.
              </p>
            </div>

            <div className="mt-5">
              <div className="mb-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  Block Builder
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Drag to reorder · use the arrows on touch devices · block order drives both the
                  preview and printed PDF.
                </p>
              </div>
              <BlockBuilder
                template={activeTemplate}
                disabled={!canEdit}
                onTemplateChange={updateActiveTemplate}
              />
            </div>
          </div>
        </div>

        <div className={"min-w-0 " + (mobileView === "preview" ? "block" : "hidden") + " xl:block"}>
          <div className="space-y-2 xl:sticky xl:top-4">
            <div className="rounded-xl border border-slate-200/80 bg-white p-3 sm:p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Live A4 preview
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {KIND_LABELS[activeKind]} template · updates as you edit
                  </p>
                </div>
                <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                  A4 · Client-safe
                </span>
              </div>
              <div className="rounded-lg bg-slate-200/60 p-2">
                <BrandedDocumentPreview
                  profile={draft}
                  template={activeTemplate}
                  data={previewData}
                />
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                Internal cost &amp; margin are never rendered on client documents.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DocumentTemplateCard;
