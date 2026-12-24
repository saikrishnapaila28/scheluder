// Daybloom Integrated Offline Manual
// Written for ordinary users — concise, practical, zero developer jargon.
// Works 100% offline inside Daybloom as compact expandable topics.

export const MANUAL_TOPICS = [
  {
    id: "getting-started",
    icon: "sparkles",
    title: "Getting started",
    summary: "Daily flow, Quick capture, and Undo",
    body: `<p><strong>Today</strong> brings your habits, water, tasks, focus timer, sleep, mood, reading, money, and breathing together on one calm page.</p>
      <ul>
        <li><strong>Quick capture:</strong> Tap <strong>+</strong> in the sidebar or press <kbd>/</kbd> to type naturally.</li>
        <li><strong>Examples:</strong> <em>“Piano Friday 3pm”</em> (task), <em>“metro ₹60”</em> (expense), <em>“read 15 pages”</em> (book), or <em>“drank 2 glasses”</em> (water).</li>
        <li><strong>Undo anything:</strong> Tap <strong>Undo</strong> on any confirmation bar or press <kbd>Ctrl</kbd>+<kbd>Z</kbd> (<kbd>⌘</kbd>+<kbd>Z</kbd> on Mac).</li>
        <li><strong>Clean slate:</strong> Ready to start fresh? Remove starter examples anytime in <strong>Settings → Data &amp; Privacy</strong>.</li>
      </ul>`,
  },
  {
    id: "habits-streaks",
    icon: "circle-check",
    title: "Habits, streaks and rewards",
    summary: "Scene lights, Manage order, XP, and rest days",
    body: `<p>Tap any habit tile on <strong>Today</strong> to check it off. Tap the small pencil or sliders button on a tile — or open <strong>Manage</strong> — to edit, recolor, reorder, or hide items.</p>
      <ul>
        <li><strong>First 8 items light the scene:</strong> Your top 8 visible habits and trackers power the glowing koi-pond pebbles or growing meadow flowers.</li>
        <li><strong>Protected rest days:</strong> Every <strong>7 check-ins</strong> on a habit earns 1 rest day. Rest days automatically bridge missed days so a quiet day never breaks your streak.</li>
        <li><strong>Hiding keeps history:</strong> Hiding a habit or built-in tracker removes it from Today without erasing your streaks. Restore it anytime in <strong>Manage</strong>.</li>
        <li><strong>Daily XP:</strong> Completing habits and daily check-ins earns points toward your daily flow ring and streak badge.</li>
      </ul>`,
  },
  {
    id: "planning",
    icon: "calendar-days",
    title: "Daily and weekly planning",
    summary: "Priorities, Compact, Time grid, Agenda, and Bucket",
    body: `<p>Use <strong>Today</strong> for immediate priorities and <strong>Week</strong> to shape the seven days ahead.</p>
      <ul>
        <li><strong>Priority dots:</strong> Tap the circle beside any task to cycle High, Medium, and Low priority, or filter Today to show priorities only.</li>
        <li><strong>Three Week views:</strong> <strong>Compact</strong> shows all seven days side by side; <strong>Time grid</strong> schedules timed blocks (toggle 15-minute snapping or drag tasks onto hours); <strong>Agenda</strong> is a focused single-day view — swipe left or right on phones to switch days.</li>
        <li><strong>Keyboard scheduling:</strong> In Time grid, click a block’s calendar icon to grab it, move with Arrow keys, and press <kbd>Enter</kbd> to place.</li>
        <li><strong>Unscheduled bucket:</strong> Park ideas with no date yet, then drag or tap quick times (9 AM, 2 PM, 6 PM) when ready.</li>
      </ul>`,
  },
  {
    id: "tracking",
    icon: "droplets",
    title: "Water, sleep and mood tracking",
    summary: "Daily water goal, sleep moon arc, tags, and notes",
    body: `<p>On phones, tap any compact summary row to open the full interactive widget.</p>
      <ul>
        <li><strong>Water:</strong> Tap the glass or <strong>Pour a glass</strong> to add water. Reaching your daily target unlocks the lemon slice. Change your target (1–24 glasses) in <strong>Manage</strong> — past days keep their original target.</li>
        <li><strong>Sleep:</strong> Drag the glowing moon along the arc, use Left/Right arrow keys for 15-minute steps, or tap the pencil to enter hours directly. Tap any weekday pill to review that night.</li>
        <li><strong>Mood &amp; Journal:</strong> Pick a mood face, tap feeling tags (like <em>Calm</em> or <em>Focused</em>), and add a short daily note. Filter past entries by mood inside <strong>Journal</strong>.</li>
      </ul>`,
  },
  {
    id: "focus-breathing",
    icon: "timer",
    title: "Focus timer and breathing",
    summary: "Custom durations, reload recovery, and Mandala breathwork",
    body: `<p>Stay steady with customizable focus intervals and a serene breathing mandala.</p>
      <ul>
        <li><strong>Custom durations:</strong> Tap the sliders button on <strong>Focus</strong> to pick presets (25/5/15 or 50/10/20) or your own minutes. If a timer is running, changes apply to your next session without interrupting the current one.</li>
        <li><strong>Reliable countdown:</strong> Active timers continue accurately across tab switches and reloads, and always credit the day you started.</li>
        <li><strong>Breathing:</strong> Open <strong>Breathing</strong> for 1m, 2m, 5m, or custom guided sessions and save a personal quote beneath the mandala. Closing early never logs unfinished minutes.</li>
        <li><strong>Audio cues:</strong> Control the focus bell, meadow cat cues, and volume in <strong>Settings → Sound</strong>. Background music isn’t bundled so timers stay light and work silently whenever you prefer.</li>
      </ul>`,
  },
  {
    id: "bookshelf",
    icon: "book-open",
    title: "Bookshelf and reading",
    summary: "Adding books, quick pages, active read, and 3D shelf",
    body: `<p>Keep track of everything you are reading, finished, or saving for later.</p>
      <ul>
        <li><strong>Add a book:</strong> Enter a title and total pages (author and cover color are optional).</li>
        <li><strong>Update progress:</strong> Tap a book on Today or the 3D shelf to use <strong>+5</strong>, <strong>+10</strong>, or <strong>+25</strong>, type a page number, add a star rating, or save a favorite quote.</li>
        <li><strong>Current active read:</strong> Reading several books at once? Tap <strong>Set current</strong> on any unfinished book to feature it on Today.</li>
      </ul>`,
  },
  {
    id: "money-vision",
    icon: "wallet",
    title: "Money and vision boards",
    summary: "Monthly budget, INR/USD, goals, Reset, and Give it a year",
    body: `<p>Track everyday spending alongside long-term direction.</p>
      <ul>
        <li><strong>Money:</strong> Tap the balance card to set a monthly budget, and log expenses in <strong>INR (₹)</strong> or <strong>USD ($)</strong>.</li>
        <li><strong>Vision board:</strong> Pin goals with optional photos, a “why it matters” line, and checkable milestones. Switch between Collage, Goals list, and Year board views.</li>
        <li><strong>Sunday reset:</strong> Reflect once a week — unfinished drafts are saved automatically if you step away before clicking Save.</li>
        <li><strong>Give it a year:</strong> Slide daily practice minutes and reading pages to see how small habits compound over 12 months.</li>
      </ul>`,
  },
  {
    id: "themes-art",
    icon: "flower-2",
    title: "Themes and interactive artwork",
    summary: "Koi Pond, Meadow Home, Day/Night, and the cottage cat",
    body: `<p>Switch scenes and lighting anytime from the top-right controls in the banner or inside <strong>Settings → Appearance</strong>.</p>
      <ul>
        <li><strong>Koi Pond:</strong> Hover or tap the glowing pebbles to send ripples across the water. Switch between Midnight navy and Sunlit jade day mode.</li>
        <li><strong>Meadow Home:</strong> Watch the sun and moon arc across the sky, grow flowers in the meadow as habits complete, and tap the cottage cat for a reaction.</li>
        <li><strong>Reduced motion:</strong> If your device enables Reduced Motion, ambient animations and hover spotlights calm automatically.</li>
      </ul>`,
  },
  {
    id: "install",
    icon: "smartphone",
    title: "Installation on Android, iOS and computers",
    summary: "Use Daybloom like a native app offline",
    body: `<p>Daybloom works in any browser and can also be installed on your home screen or desktop for faster launch and offline access.</p>
      <ul>
        <li><strong>Android (Chrome / Opera):</strong> Open <strong>Settings → Install App</strong> and tap <strong>Install app</strong>, or choose <em>Add to Home screen / Install app</em> from your browser menu.</li>
        <li><strong>iPhone &amp; iPad (Safari):</strong> Tap the <strong>Share</strong> button at the bottom of Safari, scroll down, and tap <strong>Add to Home Screen</strong>. Open the app at least once a week so iOS keeps offline storage active.</li>
        <li><strong>Windows &amp; Mac (Chrome / Edge):</strong> Click the <strong>Install</strong> icon on the right side of the address bar, or open <strong>Settings → Install App</strong>.</li>
      </ul>`,
  },
  {
    id: "accounts-sync",
    icon: "cloud",
    title: "Accounts, synchronization and offline usage",
    summary: "Local-first privacy and optional cross-device sync",
    body: `<p>Daybloom works completely offline without an account — your entries stay privately on your device.</p>
      <ul>
        <li><strong>Optional sign-in:</strong> When cloud sync is enabled for your Daybloom site, sign in under <strong>Settings → Account</strong> to keep phone, tablet, and computer in sync.</li>
        <li><strong>Merging local entries:</strong> If you already have entries on this browser before signing in, Daybloom asks whether to merge them into your account or keep them separate. Starter examples are never uploaded.</li>
        <li><strong>Offline edits:</strong> Keep checking off habits, tasks, and notes without internet. Changes queue automatically and sync the next time you open Daybloom online.</li>
        <li><strong>Signing out:</strong> Signing out clears your signed-in account cache from this browser so shared devices stay private.</li>
      </ul>`,
  },
  {
    id: "backup-troubleshooting",
    icon: "shield-check",
    title: "Backup, restore and troubleshooting",
    summary: "Exporting JSON backups, reverting restores, and quick fixes",
    body: `<p>Protect your planner before clearing browser storage or switching devices without an account.</p>
      <ul>
        <li><strong>Export backup:</strong> Open <strong>Settings → Data &amp; Privacy → Export backup</strong> to download a single JSON file containing all entries and vision photos.</li>
        <li><strong>Safe restore:</strong> Restoring a backup automatically saves a safety copy of your current planner first. If anything looks wrong, tap <strong>Undo</strong> or <strong>Revert last restore</strong>.</li>
        <li><strong>Moving between addresses:</strong> Each web address stores its own browser database. Export a backup from the old address and restore it on the new one.</li>
        <li><strong>App updates:</strong> When a newer version is ready, tap <strong>Reload now</strong> on the update bar — your active work and pending edits stay safe.</li>
      </ul>`,
  },
];
