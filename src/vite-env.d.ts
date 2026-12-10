/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly BASE_URL: string;
  readonly MODE: string;
  readonly DEV: boolean;
  readonly PROD: boolean;
  /**
   * The access code for the marketer dashboard. When it is not set the
   * dashboard is open; when it is set every dashboard route asks for it.
   * Set it in Netlify under Site configuration -> Environment variables.
   */
  readonly VITE_DASHBOARD_CODE?: string;
  /**
   * The Supabase project URL. When it is not set the dashboard runs in
   * local mode (localStorage + Google Sheets).
   */
  readonly VITE_SUPABASE_URL?: string;
  /**
   * The Supabase PUBLISHABLE (anon) key. Never put the secret key in a
   * VITE_ variable — it would be inlined into the public bundle.
   */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
