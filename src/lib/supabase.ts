
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Re-exported so the repository layer imports one module, not two. */
export type { SupabaseClient };

/**
 * The Supabase project this dashboard talks to.
 *
 * IMPORTANT: these are build-time env vars, so they are inlined into the
 * JavaScript bundle. That is exactly why they may only ever hold the
 * PUBLISHABLE key — the secret key never enters the browser. The
 * server-side Edge Functions read their own copy from their own
 * environment.
 *
 * When the variables are absent the app stays in local mode
 * (localStorage + Google Sheets), so an offline dev build and a CI build
 * never break.
 */
const rawUrl = (import.meta.env.VITE_SUPABASE_URL ?? "").trim();
const rawKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "").trim();

/** The Supabase project URL, or "" when no project is configured. */
export const supabaseUrl: string = rawUrl.replace(/\/+$/, "");

/** True when a Supabase project is configured — i.e. multi-tenant mode. */
export const isSupabaseConfigured: boolean = supabaseUrl.length > 0 && rawKey.length > 0;

/**
 * The shared Supabase client, or `null` in local mode.
 *
 * `null` is the signal every other module checks. There is deliberately no
 * "fake" client that silently no-ops — a missing configuration must never
 * be mistaken for a working backend.
 */
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, rawKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
