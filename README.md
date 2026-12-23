# Daybloom • Koi edition

Extract the folder, then double-click Start-Daybloom.cmd on Windows with Node.js 20 or later. Or open this folder in Antigravity and run npm start. Visit http://127.0.0.1:4917/ if needed. Keep the terminal open while using it. No package installation is needed to run the planner.

## Upgrading

Use the same browser profile and address to keep your original data. Stop the old server before starting this version. Export a backup in Settings first. If you switch between the private site and the local copy, use Settings → Export backup and then Restore on the other copy. Restore replaces that copy’s entries. JSON backups include private notes and photos. Keep them private. There is no automatic sync.

## Using your pond

- The moon shows the original midnight artwork. The sun switches to its daylight companion. The palette opens Living views. Day or night is saved for this browser.
- Hover a floating light to see its habit. Tap a light or the matching card to log progress. The first eight cards have lights. Further habits remain available in the grid. Use Habits to edit personal routines and see protected rest days.
- Pour eight glasses to unlock the lemon. Sleep can be entered with the moon slider, keyboard arrows or the pencil. One breathing session lasts a minute.
- Press / or click the sidebar plus to capture “piano Friday 3pm”, “metro ₹60”, “drank 2 glasses of water” or “read 15 pages”. Use the Week view to drag dated tasks. Tap the title to edit it or clear the date.
- Settings lets you rename the planner profile and remove untouched examples. On phones More opens the additional tools.

## Development

Open this directory as a project and use Antigravity-Koi.txt. The dist directory contains hand-authored source. Never clear it. npm test runs the model checks. npm ci and npm run build:vendor are only needed to rebuild third-party modules. Notices are in dist/assets/licenses.txt. The font files, two pond images, flowers and countryside illustration are bundled locally. The browser caches the shell with a service worker.
