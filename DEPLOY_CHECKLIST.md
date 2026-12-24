# Daybloom — Option B Deployment Checklist (Google Drive `appDataFolder` + Cloudflare Pages)

**Free-tier stack:** Cloudflare Pages + Pages Functions (\$0, 100,000 requests/day) + Google Drive API v3 `appDataFolder` (\$0, 15 GB+ per user's own Google account). No credit card or database required.

---

## Step 1 — Create Google Cloud OAuth Credentials (No Card Required)

1. **Create project:** Open [Google Cloud Console — New Project](https://console.cloud.google.com/projectcreate) -> Name: `Daybloom` -> **Create**.
2. **Enable Google Drive API:** Open [Google Drive API Library](https://console.cloud.google.com/apis/library/drive.googleapis.com) -> select `Daybloom` -> **Enable**.
3. **Configure OAuth Consent Screen:** Open [Google Auth Platform — Overview](https://console.cloud.google.com/auth/overview) -> **Get started**:
   - **App name:** `Daybloom`
   - **User support email & Developer contact:** your Gmail address
   - **Audience:** **External** -> **Create**
4. **Add Minimum Scope ONLY:** Open [Google Auth Platform — Data Access](https://console.cloud.google.com/auth/scopes) -> **Add or remove scopes**:
   - Search and check **ONLY** `https://www.googleapis.com/auth/drive.appdata` (*"See, create, and delete its own configuration data in your Google Drive"*).
   - Do **not** add full `drive` scope. Save.
5. **Add Test Users (Testing Mode — up to 100 free users immediately):** Open [Google Auth Platform — Audience](https://console.cloud.google.com/auth/audience) -> **Add users** -> enter your Gmail and your friends' Gmail addresses -> **Save**.
   > **Note:** In Google *Testing* mode, refresh tokens expire after **7 days** (prompting 1-tap Reconnect weekly). When ready for permanent refresh tokens and >100 public users, publish a Privacy Policy page on your Daybloom domain and click **Publish App** to complete Google's free Sensitive-Scope OAuth verification (no paid CASA audit is needed for `drive.appdata`).
6. **Create OAuth Web Client:** Open [Google Auth Platform — Clients](https://console.cloud.google.com/auth/clients) -> **Create Client** -> **Web application** -> Name: `Daybloom Web`:
   - **Authorized JavaScript origins:**
     - `http://127.0.0.1:4917` *(local dev)*
     - `https://<your-staging-branch>.<your-project>.pages.dev` *(staging — add after Step 2)*
     - `https://<your-project>.pages.dev` *(production — or your custom domain)*
   - **Authorized redirect URIs:**
     - `http://127.0.0.1:4917/api/auth/google/callback`
     - `https://<your-staging-branch>.<your-project>.pages.dev/api/auth/google/callback`
     - `https://<your-project>.pages.dev/api/auth/google/callback`
   - Click **Create** and copy **`Client ID`** and **`Client Secret`** (keep Client Secret strictly for Cloudflare Pages — never paste it into `dist/` or GitHub).

---

## Step 2 — Generate `SESSION_SECRET` Locally

Run once in PowerShell / terminal to generate a 256-bit AES-GCM cookie encryption secret:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Keep this 64-character hex string strictly for Cloudflare Pages Environment Variables.

---

## Step 3 — Deploy Staging on Cloudflare Pages (Zero Build Step)

1. Push branch `dev/master-impl` to GitHub (after reviewing commits).
2. Open [Cloudflare Dashboard — Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) -> **Create** -> **Pages** -> **Connect to Git**.
3. Select your repository (`scheluder` / Daybloom) and configure:
   - **Project name:** `daybloom` (or your preferred subdomain)
   - **Production branch:** `main` *(stays untouched until you approve merging!)*
   - **Framework preset:** `None`
   - **Build command:** *(leave completely empty)*
   - **Build output directory:** `dist`
   *(Cloudflare automatically detects `functions/api/auth/google/*.js` and `dist/_headers`.)*
4. **Set Encrypted Environment Variables (Secrets):** Go to **Pages -> daybloom -> Settings -> Variables and Secrets**:
   - Add for **Preview** (staging) first (and **Production** once approved), marking secrets as **Encrypt**:
     - `GOOGLE_CLIENT_ID` = `<your Client ID from Step 1>`
     - `GOOGLE_CLIENT_SECRET` = `<your Client Secret from Step 1>` *(Encrypt)*
     - `SESSION_SECRET` = `<64-char hex from Step 2>` *(Encrypt)*
5. Trigger a Preview deployment on `dev/master-impl` (or run `npx wrangler pages deploy dist --project-name=daybloom --branch=staging` after `npx wrangler login`).
6. Copy the exact Preview URL (e.g., `https://dev-master-impl.daybloom.pages.dev`) and add its origin + `/api/auth/google/callback` to Step 1.6 in Google Cloud Console.

---

## Step 4 — Staging Verification Checklist (Before Production Approval)

1. Visit `https://<staging-url>/api/auth/google/status` -> verify it returns `{"configured":true,"authenticated":false,"user":null}` with `Cache-Control: no-store`.
2. Open `https://<staging-url>/` on:
   - **Desktop Chrome / Edge** -> Settings -> Account -> **Continue with Google Drive** -> verify redirect sign-in, reload page (auto-renews silently with no prompt), check **Manage data** shows Drive usage + snapshots.
   - **Android Chrome** -> Install PWA -> sign into same Google account -> verify tasks/habits/water converge -> toggle Airplane mode, edit locally, reconnect -> verify automatic sync.
   - **iPhone / iPad Safari** -> **Share -> Add to Home Screen** -> open installed PWA -> sign into same Google account -> close app completely, wait/reopen -> verify silent renewal works without re-prompting.
3. Verify offline reload works with network disabled and **Sign out** clears synced entries from the device cleanly.
4. Once staging passes, approve merging `dev/master-impl` -> `main` for production release.
