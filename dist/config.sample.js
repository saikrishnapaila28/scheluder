// Copy to dist/config.js (gitignored / not committed with real deployment secrets)
// or enter these two public values inside Daybloom -> Settings -> Account & Sync.
// NEVER put a Supabase service_role key or private client secret in this file.
export default {
  supabaseUrl: "https://YOUR_PROJECT_REF.supabase.co",
  supabaseAnonKey: "YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY",
  // Optional: set to false if you only configure Email magic-link / password sign-in
  enableGoogleOAuth: true,
};
