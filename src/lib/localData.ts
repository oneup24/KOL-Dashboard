
/**
 * The browser-side copies of tenant data.
 *
 * In local mode these hold the working copy of the CRM depot and the
 * settlements ledger. In multi-tenant mode the database is the system of
 * record, so nothing tenant-shaped is written here — and signing out
 * clears whatever a previous session left behind, so a shared browser
 * never keeps another workspace's records on disk.
 */
export const CRM_ENTITIES_KEY = "legionone_crm_entities_v1";
export const SETTLEMENTS_KEY = "legionone_settlements_v1";
export const DOCUMENT_INBOX_KEY = "legionone_document_inbox_v1";
export const DOCUMENT_PROFILE_KEY = "legionone_document_profile_v1";

/** Removes every locally cached tenant record. */
export const clearLocalTenantData = (): void => {
  try {
    window.localStorage.removeItem(CRM_ENTITIES_KEY);
    window.localStorage.removeItem(SETTLEMENTS_KEY);
    window.localStorage.removeItem(DOCUMENT_INBOX_KEY);
    window.localStorage.removeItem(DOCUMENT_PROFILE_KEY);
  } catch {
    /* storage unavailable — nothing to clear */
  }
};
