// Runtime sync configuration for Daybloom.
// Primary architecture (Option B): User-owned Google Drive appDataFolder via
// Cloudflare Pages Function OAuth refresh proxy (/api/auth/google).
// Secrets (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET) live strictly
// in Cloudflare Pages Function environment variables — NEVER in this file.
export default {
  syncProvider: "gdrive", // Authoritative primary: "gdrive" | Inactive fallback: "supabase"
  googleAuthProxy: "/api/auth/google",
  // Optional direct browser GIS client ID (only if running without Pages Functions)
  googleClientId: "",
  // Inactive fallback: Supabase Free Plan (remains disabled unless explicitly configured)
  supabaseUrl: "",
  supabaseAnonKey: "",
  enableGoogleOAuth: true,
};
