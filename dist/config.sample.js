// Copy values into dist/config.js (public client config only — NEVER store secrets here).
// Daybloom enforces ONE authoritative cloud provider per user to prevent split-brain records.
export default {
  syncProvider: "auto", // "auto" | "supabase" | "gdrive"
  // Option A — Supabase (shared Postgres + Private Storage with RLS)
  supabaseUrl: "https://YOUR_PROJECT_REF.supabase.co",
  supabaseAnonKey: "YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY",
  enableGoogleOAuth: true,
  // Option B — Google Drive appDataFolder (each user owns their own 15 GB+ Google Drive storage)
  googleClientId: "YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com",
};
