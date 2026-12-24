# Daybloom — QA Verification Report & Real-Device Checklist

- **Tested Branch:** `dev/master-impl` (against live local launcher `http://127.0.0.1:4917/`)
- **Test Engines Executed:** Node.js `v24.13.0` (`npm test`), Playwright `1.66.1` (**Desktop Chromium** + **Desktop WebKit**, including emulated mobile `390×844` touch and responsive viewports `320`–`1920px`), and `impeccable detect --json --changed`.
- **Important Honesty Note:** Browser tests below were executed in headless/emulated **Chromium** and **WebKit** on Windows against a local Node server (`127.0.0.1:4917`) and a local mock Supabase RLS server (`tests/mock-supabase-server.mjs`). **Physical iPhone/iPad Safari standalone A2HS, physical Android Chrome/Opera, desktop Opera GX, and live Supabase/Cloudflare cloud endpoints have NOT been executed yet** — use Section 5 before production rollout.

---

## 1. Automated Verification Summary

| Check | Command | Latest Observed Result |
|---|---|---|
| Unit & Model Suite | `npm test` (`node test.mjs`) | **PASS** — `All schema, tracker, timer, sync & model checks passed.` |
| Mechanical UI / Craft Check | `.\.agent\skills\impeccable\scripts\impeccable.cmd detect --json --changed` | **PASS** — `[]` (0 defects) |
| Full Playwright Suite (Phases 0–3) | `npx playwright test --reporter=list` | **39/40 passed** (Chromium **20/20**, WebKit **19/20**; 1 WebKit timeout at 70s in 3-context sync test `phase3.spec.mjs:193`). After closing `ctxAlice2` before spawning `ctxBob`, re-ran `npx playwright test tests/phase3.spec.mjs --reporter=list`: **6/6 passed** (Chromium 3/3, WebKit 3/3; WebKit test 6 completed in `34.6s`). |

### Playwright Suite Matrix (Chromium & WebKit)

| Spec File | Scenarios Verified | Chromium | WebKit |
|---|---|---|---|
| `tests/phase0.spec.mjs` | Fresh schema v2 creation with zero console/page errors; v1 -> v2 IndexedDB upgrade preserving data; legacy backup restore (`habit.flower` absent) + pre-restore safety snapshot + Undo/Revert; corrupt/future `schemaVersion: 99` rejection without data loss; malformed journal `tags` sanitization; two concurrent tabs preserving edits without stale overwrite + scoped Undo. | **6/6 PASS** | **6/6 PASS** |
| `tests/phase1ab.spec.mjs` | Edit/manage habits from Today & Garden, color glow, reorder, hide/restore, built-in water target change preserving historical day targets; Focus timer customization, wall-clock reload persistence & idempotent `startedDay` crediting; Mandala breathing presets, continuous ring progress & zero abandoned logging. | **3/3 PASS** | **3/3 PASS** |
| `tests/phase1cd.spec.mjs` | `Edit habit` modal zero horizontal overflow & frosted pill toggle; `AudioManager` settings persistence, global mute, zero console errors & honest absence of fake music controls; `Add book` inline validation, zero clipping/overflow on `1366×768` & `390×844`, active read switcher, and `0px` sibling shift on 3D bookshelf hover. | **3/3 PASS** | **3/3 PASS** |
| `tests/phase2.spec.mjs` | `localhost:4917 -> 127.0.0.1:4917` HTTP 302 redirect; zero horizontal overflow across `320×568`, `360×800`, `390×844`, `412×915`, `430×932`, `683×384` (200% zoom), `768×1024`, `1024×768`, `1366×768`, `1920×1080`; balanced desktop Row 4 (`Money` + `Breathing`); phone `390×844` compact hero (`~200px`), summary-to-sheet expansion, dock-safe toast, Week Agenda default & More sheet; Mood modal tags, USD expense, Sunday Reset draft autosave, compositor `#glassSpotHost` spotlight + scroll clear, `db.photos` migration, all 4 theme variants; `prefers-reduced-motion` spotlight disable & canvas rAF pause on `document.hidden`. | **5/5 PASS** | **5/5 PASS** |
| `tests/phase3.spec.mjs` | Anonymous offline use & Service Worker offline reload; explicit local-to-account merge preview skipping untouched samples; two-device concurrent edits + additive water/delta convergence + transient 503 retry idempotency + tombstone non-resurrection; same-field journal note conflict preserving local prose draft; private photo upload & cross-account `403` RLS enforcement (Storage & REST); sign-out cache isolation & cloud data deletion. | **3/3 PASS** | **3/3 PASS** |

---

## 2. Measured Asset & Bundle Footprint (`dist/`)

Dead assets deleted in Phase 2: `dist/assets/flowers.webp`, `dist/assets/hills.webp`, `dist/assets/fraunces.woff2`.

| File | Size (Bytes) | Notes |
|---|---:|---|
| `dist/app.js` | 236,044 | Editable ES module (all 9 views, modals, widgets, UX flows) |
| `dist/glass.css` | 186,669 | Reactive glass, 4 themes, mobile/tablet/desktop responsive layout |
| `dist/assets/vendor.js` | 164,453 | Pre-bundled Dexie, Chrono-node, tree-shaken Lucide icons (zero runtime install needed) |
| `dist/model.js` | 47,351 | Shared validation, migration, tracker/timer logic, pure sync diff/merge/conflict engine |
| `dist/scene.js` | 36,524 | Koi pond / Meadow weather canvas (pauses on `document.hidden`) & `#glassSpotHost` |
| `dist/sync.js` | 28,232 | Native-`fetch` Supabase Auth/Postgres/Storage client (no heavy external SDK) |
| `dist/store.js` | 23,197 | Dexie v3 multi-scope persistence, `db.photos`, `db.outbox`, `BroadcastChannel` |
| `dist/style.css` | 22,570 | Base layout & typography tokens |
| `dist/audio.js` | 5,412 | Centralized Web Audio manager |
| `dist/sw.js` | 2,406 | `daybloom-v24` static shell cache + safe update handoff |
| `dist/assets/pond-day.webp` / `pond.webp` | 314,448 / 171,680 | Preserved Day & Night Koi Pond art |
| `dist/assets/meadow-day.webp` / `meadow.webp` | 244,390 / 155,598 | Preserved Day & Night Meadow Home art |
| `dist/assets/dm-sans.woff2` / `serif.woff2` | 36,932 / 21,032 | Local variable DM Sans & Instrument Serif fonts |

---

## 3. Visual Evidence Index (`AUDIT_PACK_V2/SCREENSHOTS/`)

All 22 screenshots and 2 WebM recordings were captured on `dev/master-impl` and key frames were visually inspected to catch and fix regressions (including mobile hero stats overlap, Meadow `Manage` button wrapping, missing `Dumbbell` icon, and Settings inline `strong` sizing):

- **Desktop 1366×768 & 1920×1080:** `01-desktop-1366-night-koi.png`, `02-desktop-1366-day-koi.png`, `03-desktop-1366-day-meadow.png`, `04-desktop-1366-night-meadow.png`, `05-desktop-1920-night-koi.png`
- **Feature Flows:** `06-modal-habit-edit.png`, `07-modal-manage-habits.png`, `08-modal-focus-timer-settings.png`, `09-modal-add-book.png`, `10-bookshelf-3d-stable.png`, `11-modal-reading-progress-1366.png`
- **Settings, Audio, PWA & Sync States:** `12-settings-signin-audio-pwa.png`, `13-settings-synced-status.png`, `14-settings-offline-status.png`
- **Tablet 768×1024:** `15-tablet-768-night-koi.png`, `16-tablet-768-day-meadow.png`
- **Phone 390×844:** `17-phone-390-night-koi.png`, `18-phone-390-day-koi.png`, `19-phone-390-day-meadow.png`, `20-phone-390-night-meadow.png`, `21-phone-390-week-agenda.png`, `22-phone-390-more-sheet.png`
- **Motion Recordings:** `demo-book-motion.webm` (stable 3D bookshelf hover + WAAPI page-turn), `demo-reactive-glass.webm` (compositor-isolated `#glassSpotHost` pointer tracking & clean clear)

---

## 4. Visual & Defect Fixes Caught During QA

1. **Mobile hero stats overlapping Day/Night toggles (390px):** Fixed by hiding `.hero:not(.minihero) .stats` cleanly on `<=600px` while keeping progress visible in the daily ring.
2. **Meadow mobile `Manage` button vertical letter wrapping:** Fixed by adding `white-space: nowrap; flex-shrink: 0;` to `.manageHabitsBtn` and compacting `.minisMeadow` sprout width on `<=600px`.
3. **Missing `Dumbbell` icon on Movement habit tile:** Restored `Dumbbell` export in `vendor.js` and rebuilt `dist/assets/vendor.js`.
4. **Global display `strong` enlarging inline bold text inside Settings sync/PWA panels:** Scoped `.accountSyncBox strong`, `.installPwaBox strong`, and `.syncMergeDialog strong` to inherit body font family/size.
5. **Optional `/config.js` HTTP 404 console noise on local-first startup:** Added empty-default `dist/config.js` so local-only loads produce zero network 404s or console errors.

---

## 5. Real-Device Checklist (For You & Friends Before Sharing Widely)

### Android (Chrome & Opera Mobile)
- [ ] Open hosted HTTPS URL; tap **Install app** (or Settings -> *App & offline mode -> Install Daybloom app*).
- [ ] Enable Airplane Mode, close and reopen the installed icon — confirm all 9 views, koi/meadow art, and tasks load offline.
- [ ] Check Today hero framing (`~200px`), tap Water/Sleep summary cards to open bottom sheets, test keyboard appearance when adding a book/task, and verify toast clears the bottom dock.
- [ ] Switch to Week -> verify Single-Day Agenda opens by default and horizontal swipe switches days smoothly.

### iPhone / iPad (Safari & Standalone A2HS)
- [ ] Open hosted HTTPS URL in Safari -> **Share -> Add to Home Screen** -> launch from Home Screen icon.
- [ ] Check notch/home-indicator safe-area padding on bottom navigation dock and bottom-sheet modal footers.
- [ ] Test Focus timer chime & Meadow cat cue **after** tapping a button (iOS WebKit audio unlock), toggle Master mute in Settings, and confirm silence holds.
- [ ] Make an offline edit, turn Wi-Fi back on, foreground the app — confirm queued sync drains cleanly on app resume (remember iOS has no background sync and can evict storage if unopened for 7 days).

### Windows / Mac Desktop (Chrome, Edge, Safari, Opera GX)
- [ ] Hover across habit tiles, water glass, and cards in all 4 themes (Koi Night/Day, Meadow Night/Day) — verify soft `#glassSpotHost` spotlight tracks smoothly with **zero backdrop-filter ghosting/flicker** on Opera GX / Chromium, and disappears on scroll or modal open.
- [ ] Test **Add book** and **Reading progress** at `1366×768` — confirm zero vertical clipping or horizontal scroll, and hover 3+ books on the 3D shelf to confirm zero sibling movement.
- [ ] Install desktop PWA from the address bar icon, run a Focus timer across a tab switch/reload, and verify optional Account sign-in + cross-device sync once Supabase is connected.
