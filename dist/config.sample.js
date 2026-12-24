// Sample runtime configuration for Daybloom (zero secrets in browser code).
// Option B (Recommended, active by default on Cloudflare Pages):
//   Configure GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and SESSION_SECRET in
//   Cloudflare Pages -> Settings -> Environment Variables. No client config edits needed!
//
// Option C (Inactive fallback — Supabase Free Plan):
//   Set syncProvider: "supabase" and fill public supabaseUrl + supabaseAnonKey.
export default {
  syncProvider: "gdrive", // "gdrive" | "supabase" | "auto"
  googleAuthProxy: "/api/auth/google",
  googleClientId: "",
  supabaseUrl: "",
  supabaseAnonKey: "",
  enableGoogleOAuth: true,
};
