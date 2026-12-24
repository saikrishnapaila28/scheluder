# Daybloom — Cross-Device Sync & Offline PWA Architecture

> **Deployment posture:** Local-first by default (zero account required). Optional cross-device sync is implemented for **Supabase Free Plan** (Auth + Postgres + Private Storage) paired with **Cloudflare Pages** static HTTPS hosting (`dist/` output). Existing `vercel.json` remains intact as an optional alternative. **No production deployment or live database migration has been run without user approval.**

---

## 1. Architecture Overview

| Layer | Technology / File | Responsibility |
|---|---|---|
| Local Source of Truth | Dexie / IndexedDB `daybloom-v1` (`dist/store.js`, DB v3) | Fast synchronous-feeling offline UI, transactional read-modify-write, cross-tab `BroadcastChannel("daybloom-v1")` revision invalidation, per-account local scope isolation (`personal` vs `user:<uid>`), separate `photos` object store, durable `outbox` table. |
| Pure Diff, Merge & Conflict Policy | `dist/model.js` | `diffStateToOutboxOps()`, `summarizeLocalDataForMerge()`, `mergePlannerStates()`, `applyRemoteChangeToState()`. Deterministic field-level merge, additive counters, tombstone protection. |
| Cloud Sync & Auth Client | `dist/sync.js` | Optional runtime config (`dist/config.js` or Settings UI), Email+Password / Magic Link OTP / Google OAuth PKCE (`S256`), token refresh, explicit local-to-account merge preview, batched outbox push (`apply_daybloom_ops`), durable cursor pull (`pull_daybloom_changes`), exponential backoff (`1.5s -> 60s`), private photo upload/lazy-download, optional Supabase Realtime wake signal, and `visibilitychange` / `focus` / `online` triggers. |
| Remote Database & RLS | `supabase/migrations/0001_initial_schema.sql` | 11 versioned per-user Postgres tables + `goal-photos` private Storage bucket (`3 MiB` limit, JPEG/PNG/WebP), strict `auth.uid() = user_id` Row-Level Security on every table and folder-scoped Storage RLS policies, `SECURITY INVOKER` RPCs. |
| Offline PWA Shell | `dist/sw.js` (`daybloom-v24`), `dist/manifest.webmanifest`, `dist/_headers` | Network-first static shell caching (22 assets), explicit exclusion of `/auth/*`, `/rest/*`, `/storage/*`, `config.js`, and authenticated headers. Safe update lifecycle (`SKIP_WAITING` only when user clicks **Reload now** so active forms, outbox, and timers are never interrupted). |

---

## 2. Entity & Local-to-Remote Mapping

All user data stays scoped by `auth.uid()`. Demo/sample entries (`sample: true`) are excluded from sync diffs and merge uploads so untouched examples are never written to a user's cloud account.

| Local State Location | Remote Postgres Table | Primary Key | Sync Semantics |
|---|---|---|---|
| `profile`, `theme`, `daylight`, `scene`, `weekMode`, `weekModeChosen`, `snap15`, `visionMode`, `breathQuote`, `forecast`, `budget`, `activeBookId`, `trackerConfig`, `timerPrefs`, `audioPrefs` | `public.planner_profiles` | `(user_id)` | Granular per-key field diff (`planner_profile:main`) |
| `tasks[]` | `public.tasks` | `(user_id, id)` | Field-level diff + `deleted_at` tombstone |
| `habits[]` (metadata) | `public.habits` | `(user_id, id)` | Field-level diff + `deleted_at` tombstone |
| `habits[].days[]` | `public.habit_checkins` | `(user_id, habit_id, day)` | Unique per habit+day check-in; unchecking records tombstone |
| `days[YYYY-MM-DD]` | `public.daily_logs` | `(user_id, day)` | Field-level diff; **additive delta** for `water` pour/less and `breath` session completion; preserves original local calendar date strings |
| `completedPomodoros[]` | `public.completed_pomodoros` | `(user_id, session_id)` | Globally unique `session_id` with `ON CONFLICT DO NOTHING` (no double XP/counts); running countdown remains device-local in `state.pomoSession` |
| `books[]` | `public.books` | `(user_id, id)` | Field-level diff + additive `page` delta on quick reading log + `deleted_at` tombstone |
| `expenses[]` | `public.expenses` | `(user_id, id)` | Field-level diff (including `INR`/`USD` currency) + `deleted_at` tombstone |
| `goals[]` | `public.goals` | `(user_id, id)` | Field-level diff + `photo_id`/`photo_path` references (no base64 in primary state) + `deleted_at` tombstone |
| `reset[YYYY-MM-DD]` | `public.weekly_resets` | `(user_id, week_key)` | JSONB prompt map merged per key + `deleted_at` tombstone |
| IndexedDB `photos` store | Private Storage bucket `goal-photos` | `<user_id>/<photo_id>.<ext>` | Compressed client-side (`maxDim=1280`, max `3 MiB`), uploaded separately after primary data, lazy-downloaded on demand, orphan delete on tombstoned goal |
| Outbox / pull cursor | `public.change_log` | `seq` (BIGSERIAL) + `UNIQUE(user_id, op_id)` | Server-ordered incremental pull cursor + exact `op_id` idempotency guard |

---

## 3. Outbox, Conflict Resolution & Deletion Policy

1. **Atomic Local Commit + Outbox Enqueue:** Inside `store.mutate()` (`dist/store.js`), mutating a signed-in user's scope (`user:<uid>`) diffs `prevSnap` vs `nextState` inside the **same Dexie read-write transaction** (`db.data`, `db.meta`, `db.outbox`). No whole-snapshot upload is ever performed.
2. **Pull-Before-Push Convergence:** `sync.syncNow()` pulls remote changes since `syncCursor`, merges them against pending local outbox items, pushes pending outbox operations in chunks of 40 via `apply_daybloom_ops`, acknowledges only server-confirmed `opId`s, and pulls canonical revisions/counters.
3. **Independent Record & Field Merging:** Concurrent edits on different records (e.g., Device A pours water while Device B adds a book) or different fields on the same record merge automatically without conflict.
4. **Explicit Set vs. Increment Semantics:** Pouring/removing water, logging Quick Capture pages, and completing breathing minutes emit explicit `deltas` (`{ water: +1 }`, `{ page: +delta }`, `{ breath: +mins }`) reconciled atomically on the server so concurrent increments converge cleanly instead of overwriting each other.
5. **Same-Field Conflict Policy (Deterministic Server Revisions):**
   - Device clocks are never trusted as conflict authority; every record tracks server-assigned monotonically increasing `revision`.
   - When a remote change has `revision > pendingOp.baseRevision` on the **same field**:
     - For prose fields (`note`, `why`, weekly reset answers), both versions are preserved non-destructively (`<remote>\n\n[Local edit kept]\n<local>`) and surfaced in Settings sync status.
     - For scalar fields, the newer server revision resolves deterministically and logs a conflict entry in UI status.
6. **Tombstones Prevent Resurrection:** Deletions stamp `deleted_at` and bump `revision`. Both server (`apply_daybloom_ops`) and client (`applyRemoteChangeToState`) ignore stale updates referencing a revision older than a tombstone, and obsolete pending local ops for deleted records are purged atomically.
7. **Scoped Inverse Undo:** Undo pushes an inverse mutation through `mutateState()`, which queues inverse field/delta operations in `db.outbox` rather than restoring an obsolete full-planner snapshot.
8. **Multi-Account Isolation & Explicit Local Merge:**
   - Anonymous usage lives in scope `personal`.
   - Signing in switches to `user:<uid>`. If `personal` has non-sample entries not yet merged for that user, Daybloom displays an explicit merge preview modal with exact item counts (*Merge local & cloud account* / *Use cloud account only* / *Cancel sign-in*).
   - Signing out attempts to drain pending ops first (or warns the user before discarding offline unsynced edits), clears `user:<uid>` from `db.data`, `db.meta`, `db.outbox`, and in-memory `photoCache`, and switches cleanly back to `personal`.
   - **Origin note:** `http://127.0.0.1:4917` and any hosted HTTPS domain have separate browser IndexedDB origins. Moving existing local localhost data to a hosted deployment requires exporting a JSON backup (`Settings -> Export backup`) and importing it on the hosted URL (or merging after sign-in).

---

## 4. Security & Privacy Verification

- **No secrets in bundle or repo:** `dist/config.js` ships with empty strings (`""`) so local-only loads emit zero HTTP 404 console errors; `dist/config.sample.js` provides the documented template. `dist/sync.js` explicitly rejects any JWT whose decoded payload has `role === "service_role"` and rejects non-HTTPS URLs (except `127.0.0.1`/`localhost` for local testing).
- **RLS Enforcement:** Every table in `0001_initial_schema.sql` enables `ROW LEVEL SECURITY` with `using (auth.uid() = user_id) with check (auth.uid() = user_id)`. Storage policies enforce `(storage.foldername(name))[1] = auth.uid()::text`.
- **XSS & Input Validation:** All user text interpolated into HTML passes through `esc()`; backup imports validate MIME prefixes, page bounds, and date keys via `validateAndMigrateBackup()`; `_headers` ships strict `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy`.
- **Automated Isolation Tests (`tests/phase3.spec.mjs`):** Verified against a strict local mock Supabase server (`tests/mock-supabase-server.mjs`) in Chromium & WebKit: Account B receives `403` attempting to read Account A's private photo or delete Account A's rows; signing out Account A removes private goals from the browser view immediately; Delete Cloud Copy clears account rows cleanly.

---

## 5. Official Free-Plan Quotas & Platform Limitations (No Card Required)

Verified against official documentation:

### Supabase Free Plan ($0/month, no credit card required)
- **Postgres database:** 500 MB per project.
- **File storage:** 1 GB total (Daybloom compresses goal photos and enforces a 3 MiB per-file limit).
- **Auth MAUs:** Up to 50,000 Monthly Active Users.
- **Inactivity pausing:** Free projects pause automatically after **7 days of inactivity** and can be unpaused manually in the Supabase Dashboard.
- **Built-in email rate limit:** Supabase's default email sender is capped at **2–4 emails/hour** project-wide (can hit `429` during magic-link/signup testing). **Recommendation:** Enable **Google OAuth** (does not consume email quota) and/or configure a free custom SMTP provider (e.g., Resend) in *Authentication -> SMTP Settings* if sharing email signups with friends.
- Official docs: [Supabase Pricing & Quotas](https://supabase.com/pricing), [Supabase Auth Rate Limits](https://supabase.com/docs/guides/auth/rate-limits), [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).

### Cloudflare Pages Free Plan ($0/month, no credit card required)
- **Static bandwidth & requests:** Unlimited static asset requests.
- **Builds:** 500 builds/month, 1 concurrent build, 25 MiB max per file, up to 20,000 files per deployment.
- **Custom domains & HTTPS:** Automatic HTTPS on `*.pages.dev` and up to 100 custom domains; `dist/_headers` applies security and `sw.js` `no-cache` headers natively to static assets.
- Official docs: [Cloudflare Pages Limits](https://developers.cloudflare.com/pages/platform/limits/), [Cloudflare Pages Headers](https://developers.cloudflare.com/pages/configuration/headers/).

### iOS / iPadOS Safari PWA Constraints
- **Install flow:** iOS Safari does not fire `beforeinstallprompt`; users install via **Share -> Add to Home Screen**. Daybloom detects iOS in *Settings -> App & offline mode* and shows these exact instructions.
- **No Background Sync API:** iOS WebKit does not wake service workers in the background. Daybloom therefore syncs reactively on app open, `visibilitychange`, `focus`, and `online` events.
- **7-day idle eviction:** iOS Safari may purge unvisited website/PWA storage after 7 days of non-use. Opening the installed app weekly (and signing into optional cloud sync or exporting periodic JSON backups) protects against eviction.

---

## 6. Step-by-Step No-Card Setup (When You Are Ready to Go Live)

1. **Create a free Supabase project** at [supabase.com](https://supabase.com/) (no card required).
2. **Apply the database schema:** Open *SQL Editor* in Supabase Dashboard, paste `supabase/migrations/0001_initial_schema.sql`, and click **Run**. Verify all 11 tables show RLS enabled and the private `goal-photos` bucket exists under *Storage*.
3. **Configure Authentication URLs:**
   - Under *Authentication -> URL Configuration*, set **Site URL** to your single canonical hosted origin (e.g., `https://daybloom.pages.dev`).
   - Add `https://daybloom.pages.dev/**` and `http://127.0.0.1:4917/**` to **Redirect URLs**.
   - Optional: enable **Google** under *Authentication -> Providers* (recommended so friends avoid the 2–4/hr default email limit).
4. **Configure Cloudflare Pages (static deploy):**
   - Create a free Cloudflare account -> *Workers & Pages -> Create -> Pages -> Connect to Git*.
   - **Build command:** *(leave empty — `dist/` is pre-bundled)*
   - **Build output directory:** `dist`
   - Do **not** deploy until you approve the branch merge to `main`.
5. **Connect the public config:**
   - Either copy `dist/config.sample.js` to `dist/config.js` with your public `supabaseUrl` and `supabaseAnonKey` before deploying, **or** enter them directly inside **Settings -> Account & sync -> Cloud endpoint config** on each browser.
   - Never place `service_role` keys anywhere in `dist/` or Git.
