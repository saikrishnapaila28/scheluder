// Optional public runtime configuration for Supabase cross-device sync.
// Leave empty for purely local-first offline use, or fill with your public
// Supabase project URL and publishable/anon key (NEVER a service_role key).
// See dist/config.sample.js and SYNC_ARCHITECTURE.md for setup details.
export default {
  supabaseUrl: "",
  supabaseAnonKey: "",
  enableGoogleOAuth: true,
};
