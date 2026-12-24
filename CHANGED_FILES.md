# Daybloom — Changed Files, Migrations, Dependencies & Rollback Guide

- **Active Development Branch:** `dev/master-impl`
- **Baseline Commit (`main`):** `bf820e8` (`Update README for Daybloom planner (Koi & Meadow editions)`)
- **Production Status:** Untouched (`main` unchanged; no live Vercel/Cloudflare deployment or live Supabase migration executed).

---

## 1. Commit History on `dev/master-impl`

| Commit | Phase | Summary |
|---|---|---|
| `1ad7829` | Phase 0 Prep | Add Playwright devDependency, `playwright.config.mjs`, and synthetic legacy/corrupt backup test fixtures (`tests/fixtures/`). |
| `f155f14` | Phase 0 | Harden shared schema v2 validation/migration (`dist/model.js`), transactional Dexie v2 store with `BroadcastChannel` revision invalidation (`dist/store.js`), scoped inverse Undo (`dist/app.js`), and Phase 0 Playwright regression suite (`tests/phase0.spec.mjs`). |
| `5e97118` | Phase 1A & 1B | Discoverable Habit Edit/Manage from Today & Garden, color swatches, reordering, hide/restore, configurable water goal preserving historical day targets, persistent Focus timer settings (`25/5/15`, `50/10/20`, custom), wall-clock `pomoSession` persistence & idempotent `startedDay` crediting, and rAF Mandala breathing presets (`tests/phase1ab.spec.mjs`). |
| `c2b24cd` | Phase 1C & 1D | Centralized `createAudioManager` (`dist/audio.js`) with persisted Settings controls & honest absence of bundled music tracks; frosted toggle & zero-overflow Edit Habit modal; dedicated `Add book` form with inline validation + 2-column responsive `Reading progress` modal + active read pinning + zero-shift fixed `.bookSlot` 3D bookshelf (`tests/phase1cd.spec.mjs`). |
| `c1a4e6a` | Phase 2 | Canonical `localhost:4917` -> `127.0.0.1:4917` redirect (`server.mjs`); desktop Row 3/4 balanced 6+6 grid (fixing Breathing orphan); mobile-first `<=600px` ~200px hero, 2-col tiles, expandable summary widgets, dock-safe toast queue, phone Week Agenda default + swipe; grid bucket drag-drop; Mood tags in quick modal; USD expense currency selector; Sunday Reset draft autosave; debounced forecast saves; `db.photos` IndexedDB photo offloading + portable JSON export; compositor-isolated `#glassSpotHost` reactive glass & strict canvas rAF pause when hidden; dead asset pruning (`flowers.webp`, `hills.webp`, `fraunces.woff2`) & `Dumbbell` icon fix (`tests/phase2.spec.mjs`). |
| `a755e15` | Phase 3 | Hardened PWA (`manifest.webmanifest`, `sw.js` `daybloom-v24`, `index.html` iOS meta tags, Cloudflare `dist/_headers`), versioned Supabase Postgres + Storage RLS migration (`supabase/migrations/0001_initial_schema.sql`), `dist/config.sample.js`, `dist/sync.js`, multi-user Dexie v3 scope isolation & atomic outbox (`dist/store.js`, `dist/model.js`), Settings Account/Sync & Install PWA UI (`dist/app.js`, `dist/glass.css`), and local mock Supabase multi-device Playwright suite (`tests/mock-supabase-server.mjs`, `tests/phase3.spec.mjs`). |
| *(Phase 4 commit)* | Phase 4 | Inline `strong` reset inside Settings sync/PWA dialogs (`dist/glass.css`), visual evidence capture script (`tests/capture-audit-evidence.mjs`), Phase 4 audit reports (`IMPLEMENTATION_STATUS.md`, `CHANGED_FILES.md`, `SYNC_ARCHITECTURE.md`, `QA_REPORT.md`), and sanitized `Daybloom-Implementation-Audit-v2.zip`. |

---

## 2. File-by-File Change Summary

### Application Source (`dist/`)
- `dist/index.html` — Added `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style`, `apple-mobile-web-app-title`, and `apple-touch-icon` for iOS Safari Add-to-Home-Screen polish.
- `dist/model.js` — Schema v2 validation & legacy migration (`SCHEMA_VERSION = 2`, optional `habit.flower`, malformed `tags` sanitization, `validateAndMigrateBackup()`, `hydrateState()`); tracker ordering/hiding & historical `waterGoalForDay()`; timer preferences & `pomoSession` normalization; Phase 3 pure sync diff, merge, conflict resolution, and tombstone helpers (`diffStateToOutboxOps`, `summarizeLocalDataForMerge`, `mergePlannerStates`, `applyRemoteChangeToState`).
- `dist/store.js` — **New module.** Transactional Dexie store upgrading `daybloom-v1` seamlessly from v1 -> v2 -> v3 (`data`, `meta`, `outbox`, `photos`). Handles per-user scope isolation (`personal` vs `user:<uid>`), atomic local + outbox commits, `BroadcastChannel("daybloom-v1")` revision invalidation, pre-restore safety snapshots (`restoreBackup`, `rollbackPreRestore`), and `db.photos` offloading + portable export.
- `dist/audio.js` — **New module.** Centralized `createAudioManager()` wrapping a single managed `AudioContext` lifecycle, gesture unlock/resume, visibility teardown, global master mute, volume scaling, and channel toggles (Focus chime & Meadow cat cues) with zero console errors.
- `dist/sync.js` — **New module.** Local-first Supabase Auth + Postgres RLS + Private Storage sync client (zero external SDK dependency added to runtime bundle; uses native `fetch`, Web Crypto PKCE `S256`, and optional WebSocket Realtime wake).
- `dist/scene.js` — Added compositor-isolated `#glassSpotHost` / `.glassSpotOrb` reactive glass highlight layer (independent of `backdrop-filter` surfaces, rAF-throttled, pointer-fine only, clears on scroll/blur/dialog/leave, disabled under `prefers-reduced-motion`); added strict canvas rAF lifecycle (`ensureRunning`, `stopLoop`, `sceneCleanup`) pausing fully when tab is hidden or hero offscreen.
- `dist/app.js` — Wired transactional `store`, `audioMgr`, and `sync`; implemented scoped inverse Undo; Habit Edit/Manage flows; Focus timer settings & wall-clock reconciliation; Mandala rAF duration presets; split `Add book` and `Reading progress` modals + WAAPI page-turn; mobile-first widget bottom sheets, Week Agenda swipe, grid drop to bucket/anytime, Mood tags in quick modal, USD expense currency, Sunday Reset draft autosave, debounced forecast saves, Account & Sync + Install PWA sections in Settings, and safe SW update prompt (`Reload now`).
- `dist/glass.css` — Balanced desktop Row 3/4 (`span 6`), fixed Edit Habit custom frosted toggle & zero overflow, 2-column responsive Reading Progress modal & fixed `.bookSlot` 3D shelf spacing, mobile `<=600px` compact hero/widgets/dock-safe toast/Meadow `Manage` button polish, `#glassSpotHost` compositor overlay, and Account/Sync + PWA status pills.
- `dist/style.css` — Removed dead `@font-face` reference to deleted `fraunces.woff2`.
- `dist/sw.js` — Upgraded cache from prior version to `daybloom-v24`; pruned dead assets (`flowers.webp`, `hills.webp`, `fraunces.woff2`); added `store.js`, `audio.js`, `sync.js`; excluded `/auth/`, `/rest/`, `/storage/`, `config.js`, and authenticated headers from caching; switched updates to explicit `SKIP_WAITING` handoff so active sessions are never abruptly reloaded.
- `dist/manifest.webmanifest` — Added `description`, `scope`, `orientation`, and explicit `any` + `maskable` icon entries (`192x192`, `512x512`, `bloom.svg`).
- `dist/_headers` — **New file.** Cloudflare Pages static security headers (CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`) and `no-cache` rules for `/sw.js`, `/config.js`, `/index.html`, `/manifest.webmanifest`.
- `dist/config.js` & `dist/config.sample.js` — **New files.** `dist/config.js` ships empty public defaults (`""`) so local-first loads incur zero 404 console errors; `dist/config.sample.js` is the documented template (no keys).
- `dist/assets/vendor.js` — Rebuilt from `vendor.js` (`164.5 kB` minified ESM) adding sync/PWA Lucide icons (`Cloud`, `RefreshCw`, `Globe`, `Download`, `Smartphone`, `CircleAlert`) and restoring `Dumbbell`.
- **Deleted Dead Assets:** `dist/assets/flowers.webp`, `dist/assets/hills.webp`, `dist/assets/fraunces.woff2` (verified zero references across `dist/` before removal).

### Infrastructure, Migrations & Tests
- `server.mjs` — Added HTTP 302 canonical redirect from `localhost:4917` -> `http://127.0.0.1:4917/` so IndexedDB origin stays unified locally.
- `vendor.js` — Added Lucide icon imports for `Dumbbell`, `Cloud`, `RefreshCw`, `Globe`, `Download`, `Smartphone`, `CircleAlert`.
- `.gitignore` — Retains `test-results/`, `playwright-report/`, `*.zip`, `node_modules/`.
- `supabase/migrations/0001_initial_schema.sql` — **New file.** Versioned Postgres tables, strict RLS policies, private `goal-photos` bucket policies, `apply_daybloom_ops`, and `pull_daybloom_changes` RPCs.
- `test.mjs` — Expanded Node unit test suite covering schema v2 validation/migration, tracker layout/water target history, timer normalization/minutes, and Phase 3 sync diffs/tombstones/merges/conflicts.
- `playwright.config.mjs`, `tests/fixtures/`, `tests/mock-supabase-server.mjs`, `tests/phase0.spec.mjs`, `tests/phase1ab.spec.mjs`, `tests/phase1cd.spec.mjs`, `tests/phase2.spec.mjs`, `tests/phase3.spec.mjs`, `tests/capture-audit-evidence.mjs` — **New dev/test files.** Full Chromium & WebKit automated regression harness and visual evidence collector.

---

## 3. Data & Storage Migration Details

| Store / Version | Upgrade Path | Backward Compatibility |
|---|---|---|
| IndexedDB `daybloom-v1` | `v1` (`data`) -> `v2` (`data`, `meta`, `outbox`, `photos`) -> `v3` (`outbox` indexed by `scope,opId,entity,recordId,ts`) | Non-destructive additive Dexie upgrades. Existing `personal` record is preserved in place; inline vision base64 photos offload seamlessly into `db.photos` on load while `exportPortableBackup()` re-embeds them for portable JSON backups. |
| Planner JSON Schema | `v1` (implicit) -> `v2` (`SCHEMA_VERSION = 2`) | Legacy backups without `schemaVersion`, `habit.flower`, `trackerConfig`, `timerPrefs`, or `audioPrefs` hydrate cleanly with defaults; malformed `days[d].tags` sanitize safely; unsupported future `schemaVersion > 2` or corrupt JSON is rejected cleanly without touching existing data. |
| Service Worker Cache | `daybloom-v23` -> `daybloom-v24` | Old `daybloom-*` caches are purged only on `activate`; active tabs never wipe IndexedDB and only reload on user confirmation (`Reload now`). |

---

## 4. Dependencies & Verified Licenses

No new runtime app dependencies were added (`npm start` still runs with zero package installs using the pre-bundled `dist/assets/vendor.js`).

| Package | Version (`package.json`) | Scope | License (Verified from `node_modules/*/package.json`) | Status |
|---|---|---|---|---|
| `dexie` | `^4.2.0` | Bundled in `dist/assets/vendor.js` | `Apache-2.0` | Existing |
| `lucide` | `^0.544.0` | Tree-shaken icons in `dist/assets/vendor.js` | `ISC` | Existing |
| `chrono-node` | `^2.8.0` | Bundled in `dist/assets/vendor.js` | `MIT` | Existing |
| `@fontsource-variable/dm-sans` | `^5.2.5` | Local font asset `dm-sans.woff2` | `OFL-1.1` | Existing |
| `@fontsource/instrument-serif` | `^5.2.5` | Local font asset `serif.woff2` | `OFL-1.1` | Existing |
| `@fontsource-variable/fraunces` | `^5.2.5` | Unused font file deleted from `dist/assets/` | `OFL-1.1` | Existing dev/source dep |
| `esbuild` | `^0.25.9` | Dev build (`npm run build:vendor`) | `MIT` | Existing |
| `prettier` | `^3.6.2` | Dev formatter | `MIT` | Existing |
| `@playwright/test` | `^1.66.1` | **Added Dev/Test only** (never bundled into `dist/`) | `Apache-2.0` | Added in Phase 0 |

---

## 5. Rollback Steps

1. **Revert to pre-implementation baseline (`bf820e8`):**
   ```powershell
   git checkout main
   ```
   *(All new work is isolated on `dev/master-impl`; `main` remains untouched at `bf820e8`.)*
2. **Rollback a specific phase on `dev/master-impl`:**
   ```powershell
   git revert <commit-hash>
   ```
3. **Browser-side data recovery (no code rollback required):**
   - Before any backup restore, Daybloom automatically stores a `pre-restore-backup` snapshot inside IndexedDB `daybloom-v1`. Click **Undo** on the toast or **Revert last restore** in *Settings*.
   - Export a portable JSON backup anytime via **Settings -> Export backup**.
