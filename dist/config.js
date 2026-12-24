// Optional public runtime configuration for Daybloom cloud sync.
// Choose ONE authoritative provider ("supabase" or "gdrive"), or leave empty for local-only mode.
// NEVER put a Supabase service_role key or a Google OAuth client_secret in this file.
export default {
  syncProvider: "auto", // "auto" | "supabase" | "gdrive"
  // Option A: Supabase Free Plan (public URL + publishable/anon key)
  supabaseUrl: "",
  supabaseAnonKey: "",
  enableGoogleOAuth: true,
  // Option B: User-Owned Google Drive appDataFolder (public OAuth Web Client ID only — NO client_secret)
  googleClientId: "",
};
