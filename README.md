# Daybloom (`scheluder`)

A serene, offline-first personal planner built with frosted liquid glassmorphism, living illustrated scenes, and tactile micro-interactions. Runs locally with zero runtime installation or external accounts—all data stays private in your browser's IndexedDB (`daybloom-v1`).

## Scenes & Themes

- **Koi Pond (Night & Day)**: Midnight navy reflections and sunlit jade water with animated koi ripples, firefly glints, hoverable water-drop pebbles, and matching crystal habit cards.
- **Meadow Home (Night & Day)**: Velvet twilight purple and warm sunrise cottage vistas with rising sun/moon cycles, twinkling stars & floating lanterns, sprouting habit flowers that bloom into full petals when completed, and an interactive cottage cat you can pet.
- **Glassmorphism & Motion**: Hardware-composited liquid glass cards, spring-tuned interactions, native-FPS canvas atmosphere, custom themed cursors, and full `prefers-reduced-motion` support.

## Features

- **Today Dashboard**: Daily completion focus ring, top priorities strip, live Pomodoro status, current read progress, 8 luminous habit tiles (partial & full curved fills + sparkle bursts), animated pouring water pitcher (8 glasses unlock a lemon slice), moon sleep arc (drag or keyboard arrows), Pomodoro focus timer (`25m` / `5m` / `15m` + singing-bowl chime), mood check-in with feeling tags, and Indian mandala breathing with an editable personal mantra quote.
- **Week Planner**: Switch between **Compact**, interactive **Time Grid** (drag-and-drop with optional `15m` snapping), and touch-friendly **Agenda** with quick nudge controls (`±15m`, next day, bucket) and `P1`/`P2`/`P3` priority cycling.
- **Quick Capture (`/`)**: Natural-language parsing for scheduled tasks (`"Piano Friday 3pm"`), INR/USD expenses (`"metro ₹60"`), hydration (`"drank 2 glasses of water"`), and reading logs (`"read 15 pages"`), with interactive disambiguation and Undo toasts.
- **Habits Garden**: Smart auto-matched habit emblems, 7-day interactive history pills, and automatic rest-day banking (1 rest day earned per 7 check-ins).
- **Mood Tracker & Journal**: 14-day visual mood timeline, top feeling summaries, mood filter chips, and full journal notes.
- **3D Bookshelf**: Interactive 3D textured book spines that tilt open sideways on hover with randomized palettes, plus a 3D page-turning progress modal with author, 5-star ratings, and favorite quotes.
- **Money & Sunday Reset**: Monthly INR/USD expense tracking against a budget target, plus guided weekly reflection prompts.
- **Vision Board & Give It a Year**: Masonry vision collage, milestone-tracked goals with custom photo uploads, annual board view, and a live 365-day craft/reading compounding simulator.

## Quick Start (Local)

Requirements: Node.js 20 or later (no `npm install` needed to run the built app).

```powershell
npm start
```

Or on Windows, double-click `Start-Daybloom.cmd` and open:

```text
http://127.0.0.1:4917/
```

Run model & logic checks anytime:

```powershell
npm test
```

*(Note: Only run `npm ci && npm run build:vendor` if you modify bundled third-party dependencies in `vendor.js`. The `dist/` directory holds the hand-authored source files.)*

## Deploying

`vercel.json` is preconfigured for zero-build static deployment serving `dist/` (with `Cache-Control: no-cache` on `sw.js` for clean PWA/offline updates). Import the repository in Vercel or deploy via Vercel CLI (`npx vercel --prod`).

## Backups & Privacy

Your planner stores entries locally in `daybloom-v1`. Use **Settings → Export backup** and **Restore** to move JSON backups safely between browsers or hosted copies. Notice that exported JSON backups contain your personal notes and uploaded goal photos—keep them private. Third-party notices are listed in `dist/assets/licenses.txt`.
