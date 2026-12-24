# Daybloom — Final Visual Polish & Copy Audit

- **Before Reference:** `AUDIT_PACK_V2/SCREENSHOTS/` (commit `54f8880`)
- **After Reference:** `AUDIT_PACK_V3/SCREENSHOTS/` (23 fresh captures across desktop `1366×768` & `1920×1080`, tablet `768×1024`, and phone `390×844`)

---

## 1. Copy Removed, Shortened, or Relocated to the Offline Manual

| Surface | Removed / Simplified Copy | Relocated To |
|---|---|---|
| **Today · Focus** | Removed redundant `"Pomodoro focus timer"` subtitle when 0 sessions logged. | Manual → *Focus timer and breathing* |
| **Today · Breathing** | Removed `"Take a minute for yourself."` filler line when 0 minutes logged (only displays logged minutes or personal quote). | Manual → *Focus timer and breathing* |
| **Today · Tasks, Mood, Water, Sleep** | Shortened empty states (`"Nothing planned yet"`, `"No priority tasks"`), `"Add a note…"`, `"Drag or arrow keys"`, and removed `"Tap to open glass"` / `"Tap to drag moon arc"` filler captions on mobile summary rows. | Manual → *Water, sleep and mood tracking* & *Daily and weekly planning* |
| **Week** | Removed multi-sentence `.weekHint` paragraphs in Compact and Time Grid; shortened empty states (`"No unscheduled tasks"`, `"No tasks scheduled"`). | Manual → *Daily and weekly planning* |
| **Habits (Garden)** | Removed top rest-day explainer paragraph (`"Every seven check-ins earn a rest day..."`) and hidden-habits explainer subtitle; shortened `"Manage & trackers"` -> `"Manage"`. | Manual → *Habits, streaks and rewards* |
| **Bookshelf, Vision, Give it a year** | Shortened empty states (`"No books yet"`, `"Pin goals, photos, or milestones..."`); removed decorative `"The year ahead"` eyebrow kicker; removed redundant `"Music, art, or focused skill"` and `"Pages compounded over 365 days"` subtitles. | Manual → *Bookshelf and reading* & *Money and vision boards* |
| **Quick Capture** | Removed repetitive `.captureHint` paragraph (`"Try 'Piano Friday 3pm'..."`); kept concise placeholder and `<kbd>Enter</kbd> add · <kbd>Esc</kbd> close`. | Manual → *Getting started* |
| **Manage Habits Modal** | Removed top `.manageNote` and water-goal historical explanation paragraph; stripped repeated `"Built-in · Shown in Today + Scene lights"` text on every row in favor of numbered scene badges `1–8` + subtle `Scene` pill; moved `Done` + `Guide` into sticky `.dialogFoot` so `Done` is **never clipped**. | Manual → *Habits, streaks and rewards* & *Water, sleep and mood tracking* |
| **Settings** | Simplified from cluttered boxed cards into 5 clean hairline-divided sections: **Appearance**, **Account**, **Sound**, **Data & Privacy**, **Install App**. Removed `"Entries stay in this browser..."`, `"Background music / ambience tracks are not bundled..."`, and all Supabase / URL / API key / `service_role` developer wording from ordinary user UI. | Manual → *Accounts, synchronization and offline usage*, *Focus timer and breathing*, *Backup, restore and troubleshooting*, *Installation* |
| **Phone More Sheet** | Shortened `"More to explore"` -> `"More"`, `"Settings & sync"` -> `"Settings"`, and added **Manual** directly in the grid. | Integrated in app |

---

## 2. Visual & Interaction Fixes Verified

1. **Integrated Offline Manual (`dist/manual.js`, `sw.js` `daybloom-v25`):** Permanent `BookOpenText` sidebar item right above `Settings` (collapsed tooltip/aria-label, expanded `"Manual"` label, phone More sheet entry), 11 compact expandable `<details>` topics written for everyday users, verified working 100% offline with zero network errors.
2. **Unclipped `Done` in Manage Habits:** Sticky `.dialogFoot` keeps `Guide` and `Done` fully visible at all viewport heights (`1366×768` and `390×844`).
3. **Non-Overlapping Notifications:** Toasts triggered inside any open dialog (`dialog #toast`) float cleanly at top-center (`top: max(14px, env(safe-area-inset-top))`), never covering Settings `Cancel`/`Save` or dialog forms; desktop page toasts sit cleanly at bottom-right; mobile page toasts stay centered above the fixed dock.
4. **Accessible Skip Link:** `.skip-link` uses `clip-path: inset(50%); opacity: 0; pointer-events: none;` at rest and reveals instantaneously on `:focus-visible` via keyboard `Tab`.
5. **Separated Account vs. Developer Config:** Normal users only see ordinary auth actions (`Sign in`, `Create account`, `Email link`, `Continue with Google`, `Sync now`, `Sign out`, `Manage data`) when a backend is configured, or a clean `"Local only"` state without broken buttons when unconfigured. Developer self-hosted configuration stays separated behind `?dev=1` / `window.__daybloom.openDevServerConfig()`.
