import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { seedMessageTemplates } from "@/data/messageTemplates";
import type { MessageChannel, MessageScope, MessageTemplate } from "@/types";

/** Where the marketer-edited copy lives between sessions. */
const STORAGE_KEY = "legionone_message_templates_v1";

/** The fields a custom template is created from. */
export interface NewTemplateInput {
  name: string;
  scope: MessageScope;
  channel: MessageChannel;
  body: string;
}

interface MessageTemplatesContextValue {
  /** Templates the marketer has edited — seeded from `seedMessageTemplates`. */
  templates: MessageTemplate[];
  /** Replace the body of a single template. */
  updateTemplateBody: (id: string, body: string) => void;
  /** Add a template the marketer wrote for this client. */
  addTemplate: (input: NewTemplateInput) => MessageTemplate;
  /** Delete a custom template. Shipped templates cannot be deleted. */
  deleteTemplate: (id: string) => void;
  /** Restore every template to the shipped copy. */
  resetTemplates: () => void;
  /** All templates registered for a given scope. */
  byScope: (scope: MessageScope) => MessageTemplate[];
}

const MessageTemplatesContext = createContext<MessageTemplatesContextValue | null>(
  null,
);

/** True when a stored value still looks like a template. */
const isTemplate = (value: unknown): value is MessageTemplate => {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<MessageTemplate>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.name === "string" &&
    typeof candidate.scope === "string" &&
    typeof candidate.channel === "string" &&
    typeof candidate.body === "string" &&
    typeof candidate.isDefault === "boolean"
  );
};

/**
 * The starting template list.
 *
 * Stored edits win for the ids they cover, but the shipped order is kept and
 * any shipped template the store predates is appended — otherwise a marketer
 * who edited one template in an older build would never see the new cockpit
 * templates. Custom templates keep their place at the end.
 */
const initialTemplates = (): MessageTemplate[] => {
  if (typeof window === "undefined") return seedMessageTemplates;

  let stored: MessageTemplate[] = [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) stored = parsed.filter(isTemplate);
    }
  } catch {
    stored = [];
  }

  if (stored.length === 0) return seedMessageTemplates;

  const byId = new Map(stored.map((template) => [template.id, template]));
  const shipped = seedMessageTemplates.map((template) => byId.get(template.id) ?? template);
  const shippedIds = new Set(seedMessageTemplates.map((template) => template.id));
  const custom = stored.filter((template) => !shippedIds.has(template.id));
  return [...shipped, ...custom];
};

/**
 * Holds the editable copy of the outreach messages.
 *
 * Persisted to localStorage so the founder writes a client-specific template
 * once and still has it after a refresh or a browser restart.
 */
export const MessageTemplatesProvider = ({ children }: { children: ReactNode }) => {
  const [templates, setTemplates] = useState<MessageTemplate[]>(initialTemplates);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
    } catch {
      // A full or blocked store must not break the dashboard. The templates
      // still work for this session.
    }
  }, [templates]);

  const updateTemplateBody = useCallback((id: string, body: string) => {
    setTemplates((prev) =>
      prev.map((t) => (t.id === id ? { ...t, body } : t)),
    );
  }, []);

  const addTemplate = useCallback(
    (input: NewTemplateInput): MessageTemplate => {
      const created: MessageTemplate = {
        id: "TPL-CUSTOM-" + Date.now().toString(36).toUpperCase(),
        name: input.name.trim(),
        scope: input.scope,
        channel: input.channel,
        body: input.body,
        isDefault: false,
      };
      setTemplates((prev) => {
        // A second template created in the same millisecond must not collide.
        let id = created.id;
        let bump = 1;
        while (prev.some((t) => t.id === id)) {
          id = created.id + "-" + bump;
          bump += 1;
        }
        return [...prev, { ...created, id }];
      });
      return created;
    },
    [],
  );

  const deleteTemplate = useCallback((id: string) => {
    setTemplates((prev) =>
      prev.filter((t) => t.id !== id || t.isDefault),
    );
  }, []);

  const resetTemplates = useCallback(() => {
    setTemplates(seedMessageTemplates);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to do — the in-memory copy is already restored.
    }
  }, []);

  const byScope = useCallback(
    (scope: MessageScope) => templates.filter((t) => t.scope === scope),
    [templates],
  );

  const value = useMemo(
    () => ({
      templates,
      updateTemplateBody,
      addTemplate,
      deleteTemplate,
      resetTemplates,
      byScope,
    }),
    [templates, updateTemplateBody, addTemplate, deleteTemplate, resetTemplates, byScope],
  );

  return (
    <MessageTemplatesContext.Provider value={value}>
      {children}
    </MessageTemplatesContext.Provider>
  );
};

export const useMessageTemplates = (): MessageTemplatesContextValue => {
  const ctx = useContext(MessageTemplatesContext);
  if (!ctx) {
    throw new Error("useMessageTemplates must be used within a MessageTemplatesProvider");
  }
  return ctx;
};
