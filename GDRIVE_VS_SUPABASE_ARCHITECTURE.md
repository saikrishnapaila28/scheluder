# Daybloom — User-Owned Google Drive `appDataFolder` vs Supabase Sync Architecture

> **Status:** Working Proof of Concept implemented alongside the existing Supabase engine on branch `dev/master-impl` (zero existing Supabase code removed; neither backend deployed or connected to production accounts).
> **Scope:** Strictly individual personal planner (zero collaboration, team, or social features).

---

## 1. Executive Summary & Recommendation

**Short Answer:** For an individual personal planner shared with friends at **\$0 recurring cost** where you never want a shared database quota or 7-day inactivity pause to become a bottleneck, **User-Owned Google Drive (`appDataFolder`) is structurally superior on cost, storage scaling, and privacy**, with **one critical caveat around OAuth token renewal on static SPAs and iOS PWAs**.

| Option | Verdict | Best Fit |
|---|---|---|
| **Option A: Pure Static SPA + Google Drive `appDataFolder`** *(implemented in `dist/sync-gdrive.js`)* | **Best for strict zero-backend / maximum privacy** | Works today with zero server code, zero secrets, 15 GB+ per user, never pauses. **Trade-off:** Google public browser clients receive **1-hour access tokens and no refresh tokens**, so users occasionally tap **"Reconnect Google Drive"** (1 tap) when opening the app after >1 hour (especially on iOS Safari / standalone PWAs where Apple ITP blocks silent iframe refresh). |
| **Option B: Google Drive `appDataFolder` + Thin Cloudflare Pages Function OAuth Proxy** *(recommended production upgrade if you choose Drive)* | **Best Overall for Friends & Daily iPhone/Android Use** | Keeps **100% of user planner data inside each user's private Google Drive** (still \$0, 15 GB+/user, zero shared DB, zero inactivity pause), while a tiny stateless Cloudflare Pages Function holds the OAuth `client_secret` server-side to issue `HttpOnly` refresh cookies so iPhone/Android/desktop devices renew tokens silently for months without re-prompting. |
| **Option C: Existing Supabase Free Plan** *(preserved in `dist/sync.js`)* | **Best for instant multi-device realtime & email/password sign-in without a Google account** | Zero re-auth friction on iOS PWAs (rotating refresh tokens built in) and live WebSocket wake between simultaneously open devices. **Trade-offs:** Shared **500 MB Postgres DB** + **1 GB Storage** across all users, **projects pause after 7 days of inactivity** on the Free plan, and built-in auth emails are severely rate-limited (~2–4/hour). |

**Our Recommendation:**
1. **Keep the single-authoritative-provider architecture** already built (`global:syncProvider` locks an active profile to strictly `"gdrive"` OR `"supabase"` — never both — preventing split-brain cloud records).
2. **Test the Google Drive `appDataFolder` POC locally** (already passing automated Chromium + WebKit tests against our local Drive v3 mock server).
3. **If all friends have Google accounts and you want long-term \$0 storage with zero shared-DB ceiling or 7-day pausing**, adopt **Google Drive `appDataFolder`** — starting with **Option A** (pure static SPA, zero backend) during private friend testing (up to 100 test users in Google Cloud Console without waiting for OAuth verification), and adding **Option B** (a ~90-line Cloudflare Pages Function OAuth refresh proxy) only if friends find the 1-tap Reconnect prompt on iOS Safari inconvenient.
4. **Keep Supabase (`dist/sync.js`)** only if you specifically need non-Google email/password sign-in or instant live-typing sync between two devices open at the exact same second and are willing to accept the 500 MB shared DB cap + 7-day inactivity pause risk.

---

## 2. Side-by-Side Technical Comparison

| Dimension | Google Drive `appDataFolder` (User-Owned) | Supabase Free Plan (Shared Cloud DB) |
|---|---|---|
| **Storage Quota & Scaling** | **User-owned:** Counts against each user's own Google Account (15 GB+ free per person). 100 friends = 1,500+ GB combined capacity, zero developer storage cost. | **Developer-shared:** 500 MB Postgres database + 1 GB object storage shared across *all* users combined. Vision board photos can fill 1 GB quickly. |
| **Inactivity / Sleeping** | **Never pauses.** Google Drive remains available continuously even if nobody opens Daybloom for months. | **Pauses after 7 days of inactivity** on the Free plan; requires manual dashboard unpause to resume sync. |
| **API Rate Limits & Cost** | **\$0.** Drive API v3 standard tier allows up to **1,000,000,000 quota units/day** (~1,000,000/min/project, ~325,000/min/user). Personal planner sync uses ~2–6 requests per edit session. | **\$0** on Free tier (50,000 MAUs, 5 GB egress/month). Built-in SMTP email limited to ~2–4 emails/hr unless custom SMTP configured. |
| **Privacy & Trust Model** | **Highest privacy.** Developer never hosts, sees, backs up, or has admin access to user journals, finances, mood logs, or photos. Files live in a hidden app-specific Drive space (`appDataFolder`) inaccessible to other apps and even hidden from casual Drive browsing. | **Strong with RLS, but developer-hosted.** Postgres Row-Level Security isolates users from each other, but the project owner still holds database administration access and bears operational/compliance responsibility. |
| **Minimum Permissions / Secrets** | Single scope: `https://www.googleapis.com/auth/drive.appdata`. **Zero `client_secret`** in browser bundle (public OAuth Client ID only). Cannot read/list/modify any other Google Drive files. | Public Supabase URL + publishable `anon` key only (`service_role` rejected in client code). |
| **OAuth Consent & Publishing** | `drive.appdata` is classified by Google as a **Sensitive Scope** (NOT Restricted — so **no paid CASA Tier 2/3 security assessment** is required, unlike full `drive` scope). In **Testing mode**, up to **100 test users** work immediately (with Google's "Unverified app" screen). Publishing publicly to >100 users requires free **Google OAuth Verification** (privacy policy URL + short demo video). | Email/password works immediately without Google review; enabling "Continue with Google" in Supabase uses only basic `openid email profile` scopes (non-sensitive, faster verification). |
| **Token Renewal & iOS Safari PWA** | **Key trade-off (Pure SPA):** Google Identity Services (`initTokenClient`) issues **1-hour access tokens and NO refresh tokens** to browser SPAs. Silent iframe refresh (`prompt: "none"`) is frequently blocked by **Apple ITP** in iOS Safari and standalone Add-to-Home-Screen PWAs. Result: periodic 1-tap **"Reconnect Google Drive"** prompt after expiry. Local edits are never blocked and queue safely in IndexedDB. *(Solved cleanly by Option B Cloudflare Pages Function proxy if desired.)* | **Seamless:** Supabase Auth issues rotating refresh tokens usable directly from static SPAs and iOS standalone PWAs, keeping sessions alive across days/weeks without re-login. |
| **Cross-Device Identification** | `GET /drive/v3/about?fields=user(emailAddress,permissionId),storageQuota` returns Google's stable, immutable `permissionId` plus email using **only** `drive.appdata` — no extra `email`/`profile` scopes required. Local IndexedDB scope is `gdrive:<permissionId>`. | Supabase Auth UUID (`auth.uid()`). Local IndexedDB scope is `user:<uuid>`. |
| **Automatic Sync & Realtime** | **Event-driven + Foreground sync:** Pushes compressed op-log batch on debounced edits, online reconnect, tab focus, and app reopen. No server push socket, so Device B sees Device A's edit the next time Device B opens/focuses or taps Sync. | **Event-driven + Realtime WebSocket wake:** Same foreground/reconnect triggers, plus Postgres Realtime channel wakes an already-open second device within ~1–2 seconds. |
| **Conflict & Offline Safety** | **Identical deterministic engine:** Immutable per-device gzipped op logs (`ops-v<lamport>-<deviceId>-<uid>.json.gz`) + causal Lamport clock tie-breaking + additive water/breath/page deltas + non-destructive prose merge + tombstones + safe snapshot compaction. Never overwrites whole planner with stale snapshot. | Transactional Postgres RPC (`apply_daybloom_ops`) with server-assigned monotonic `seq` + `change_log` cursor + identical local conflict/tombstone logic. |
| **Backup, Recovery & Storage Controls** | Built-in **versioned snapshot history** (retains 2 newest compressed snapshots inside `appDataFolder` for 1-click recovery), live Drive quota/footprint readout, manual **Compact now**, **Delete cloud copy**, plus existing offline JSON export/import. | Existing offline JSON export/import + **Delete cloud copy** (no automatic point-in-time snapshot picker on Free tier). |

---

## 3. How the Google Drive `appDataFolder` Prototype Works

Implemented in [`dist/sync-gdrive.js`](file:///d:/planner%20site/dist/sync-gdrive.js) while preserving Dexie (`daybloom-v1`), `dist/model.js`, `dist/store.js`, and `dist/sync.js` intact:

### 3.1 File Layout Inside Private `appDataFolder`
No shared mutable JSON file is ever blindly overwritten by two devices. Instead, every device writes **immutable, gzip-compressed files** (using native browser `CompressionStream("gzip")` / `DecompressionStream("gzip")` with uncompressed JSON fallback):

1. **Incremental Operation Logs:**
   `ops-v<8-digit-lamport>-<deviceId>-<uid>.json.gz`
   - Contains only the batched field-level mutations, additive deltas (`water`, `breath`, `page`), or tombstones (`deletedAt`) from that device's Dexie `outbox`.
   - Two offline devices editing simultaneously each upload their own distinct immutable file — **zero file-level overwrite races**.
   - On pull, unseen op files are sorted deterministically by `(lamport ASC, deviceId ASC, name ASC)` and replayed idempotently through `store.applyRemoteBatch` (deduplicated by `opId`).
2. **Versioned Compressed Snapshots:**
   `snapshot-v<8-digit-lamport>-<deviceId>-<uid>.json.gz`
   - Contains the hydrated planner state (with `goal.photo = ""` stripped so base64 images are never duplicated inside text snapshots), `revMap` (including tombstones), `coveredOpIds`, and `coveredOpFiles`.
   - New devices hydrate in 1 snapshot download + any subsequent op logs instead of replaying months of history.
3. **Separate Compressed Vision Photos:**
   `photo-<photoId>.<webp|png|jpg>`
   - Uploaded and lazy-downloaded independently of planner text sync; capped at 3 MB per image.
   - Orphaned Drive photo files are pruned best-effort when their owning goal has been tombstoned.

### 3.2 Safe Compaction Protocol
When the number of uncompacted `ops-*` files reaches `compactThreshold` (default `20`; tested at `3` in Playwright), compaction follows a strict crash-safe 3-step order:
1. **Upload & verify** the new gzipped `snapshot-v<N+1>-...json.gz` first (asserting Drive returns a valid file `id`).
2. **Persist** the new `syncCursor` and `gdriveSeenFiles` locally.
3. **Prune** superseded `ops-*` files and snapshots older than the **2 most recent snapshots** (keeping 1 prior snapshot for built-in recovery).
If the tab closes, internet drops, or Drive rejects a request at step 1, zero op logs are deleted and zero data is lost.

### 3.3 Non-Blocking Resilience (Zero Lockout)
- **Expired 1-hour OAuth token (`401`):** Sets status to `auth_expired` (`Reconnect needed`), shows a 1-tap **Reconnect Google Drive** button in Settings, keeps all pending edits safely queued in Dexie `outbox`, and drains them automatically upon reconnect.
- **Google Drive storage full (`403 storageQuotaExceeded`):** Sets status to `quota_exceeded` (`Storage full`), alerts the user non-destructively, never blocks local planner reads/writes, and resumes once space is freed or old snapshots are compacted.
- **Rate limits (`429`) / transient network failures:** Exponential backoff with jitter (1.5s -> 60s max); zero busy loops.
- **Offline:** Full PWA functionality via Service Worker (`daybloom-v26`) + Dexie; automatic drain on `online` / `visibilitychange`.

### 3.4 Single Authoritative Provider Lock
To guarantee a user's planner can never split-brain across two cloud backends:
- `store.getGlobalMeta("syncProvider")` records the active authoritative provider (`"gdrive"` or `"supabase"`).
- Both `dist/sync.js` and `dist/sync-gdrive.js` enforce `canActivateProvider(provider)` **before** contacting any auth server.
- Attempting to connect a second provider while one is active is rejected with an explicit message (*"Sign out first to switch sync provider."*). Signing out flushes/confirms pending edits, purges the isolated account cache, returns cleanly to local-only `"personal"`, and releases the provider lock.

---

## 4. iOS Safari & Mobile PWA Considerations

| Behavior | Impact on Daybloom | Mitigation Implemented |
|---|---|---|
| **Apple ITP (Intelligent Tracking Prevention)** | Blocks third-party cookies inside hidden OAuth iframes on iOS Safari & standalone A2HS PWAs, causing silent GIS token refresh (`prompt: "none"`) to fail after 1 hour. | Local planner never blocks; status cleanly transitions to `Reconnect needed` with a 1-tap interactive **Reconnect Google Drive** button. For zero-prompt renewal, add the optional Cloudflare Pages Function OAuth refresh proxy (Option B). |
| **No Background Sync API on iOS WebKit** | Neither Google Drive nor Supabase can sync while an iOS PWA is suspended in the background. | Both engines sync automatically on app open, `visibilitychange`, `online`, and debounced foreground edits; pending edits remain durable in IndexedDB. |
| **7-Day Safari Script-Writable Storage Eviction** | Safari may evict IndexedDB in browser tabs unused for 7+ days (A2HS installed PWAs have stronger persistence). | Both cloud sync AND 1-click JSON Export/Restore protect long-term data. |
| **Origin-Scoped IndexedDB** | `http://127.0.0.1:4917` and a hosted `https://...` URL have separate IndexedDB stores. | Export JSON backup on localhost -> Restore on hosted HTTPS PWA -> Merge into chosen cloud account. |

---

## 5. Proof-of-Concept Verification Evidence

Tested locally against our deterministic mock Google Drive REST API v3 + OAuth server ([`tests/mock-gdrive-server.mjs`](file:///d:/planner%20site/tests/mock-gdrive-server.mjs)) in [`tests/phase5_gdrive.spec.mjs`](file:///d:/planner%20site/tests/phase5_gdrive.spec.mjs) across **both Chromium and WebKit** plus unit tests in [`test.mjs`](file:///d:/planner%20site/test.mjs):

- **Unit (`npm test`):** `gzipJson` / `gunzipJson` binary round-trip (`0x1f 0x8b` gzip magic bytes verified).
- **Single Authoritative Provider Lock:** Verified Google Drive blocks Supabase signup/signin until signed out, and Supabase blocks Google Drive until signed out (with zero orphan auth calls).
- **Two-Device Concurrent Offline Convergence:** Verified Device 1 & Device 2 offline simultaneous edits (water `+2` + `+3` -> `5`, new book `"Dune"`, task deletion tombstone preventing resurrection, same-field journal prose conflict preserving local draft) converge via compressed `ops-*.json.gz` files without overwriting the whole planner.
- **Safe Compaction, Photo Separation & Snapshot Recovery:** Verified snapshot upload strictly precedes op-log deletion in server event trace, vision photos upload separately as `photo-<id>.png` and lazy-download on Device 2, and **Manage Google Drive data** restores a prior snapshot cleanly.
- **Non-Blocking Failure Recovery:** Simulated `401` token expiration and `403 storageQuotaExceeded` — confirmed local edits continue uninterrupted, pending ops remain queued, and `Reconnect` / quota clearing drains the outbox to `synced`.
- **Cross-User Isolation:** Verified User B's `appDataFolder` never exposes User A's files.

> **Honest Verification Boundary:** These automated tests ran against a faithful local mock of Google Drive v3 (`127.0.0.1`) rather than live Google Cloud OAuth servers or physical iPhone/Android hardware. Before enabling live Google Drive sync for friends, verify live OAuth popup & reconnect flow on real iOS Safari (standalone PWA), Android Chrome, and desktop Chrome using a Google Cloud OAuth Web Client ID.

---

## 6. No-Card Setup Guide (When You Approve Moving Forward)

If you choose **Option A (Pure Static Google Drive `appDataFolder`)**:
1. Open [Google Cloud Console](https://console.cloud.google.com/) (no billing card required) and create a project (e.g., `Daybloom`).
2. Enable **Google Drive API** under *APIs & Services -> Library*.
3. Configure **Google Auth Platform / OAuth Consent Screen** as **External** -> **Testing** mode:
   - Add scope: `https://www.googleapis.com/auth/drive.appdata` ONLY.
   - Add your email and your friends' Gmail addresses under **Test users** (up to 100 free users immediately; no verification wait).
4. Create an **OAuth 2.0 Client ID -> Web application**:
   - Add Authorized JavaScript origins: `http://127.0.0.1:4917` (local testing) and your hosted HTTPS Cloudflare Pages / Vercel origin.
   - Copy ONLY the **Client ID** (`*.apps.googleusercontent.com`) into `dist/config.js` (`syncProvider: "gdrive"`, `googleClientId: "..."`). **Never copy or use the Client Secret in `dist/`.**
5. When ready to open beyond 100 test users, publish a simple Privacy Policy page on your Daybloom domain and submit the free Google OAuth Sensitive-Scope Verification (no paid CASA audit needed for `drive.appdata`).
