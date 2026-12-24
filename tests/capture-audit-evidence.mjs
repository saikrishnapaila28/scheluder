import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createMockSupabaseServer, MOCK_ANON_KEY } from "./mock-supabase-server.mjs";

const OUT_DIR = path.resolve("AUDIT_PACK_V2/SCREENSHOTS");
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = "http://127.0.0.1:4917";

async function shot(page, name, opts = {}) {
  const target = path.join(OUT_DIR, name);
  await page.waitForTimeout(350);
  await page.screenshot({ path: target, ...opts });
  console.log("Captured", name);
}

const mockSrv = createMockSupabaseServer();
const mockUrl = await mockSrv.listen();
const browser = await chromium.launch();

try {
  // 1. Desktop 1366x768 & 1920x1080 across all 4 theme variants + feature modals
  const ctxDesk = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctxDesk.newPage();
  await page.goto(BASE);

  // Add realistic synthetic entries (a book + priority task) so every widget looks rich
  await page.locator('[data-do="addBook"]').first().click();
  await page.locator("#bookTitleInput").fill("Atomic Habits");
  await page.locator("#bookAuthorInput").fill("James Clear");
  await page.locator("#bookTotalInput").fill("320");
  await page.locator("#bookPageInput").fill("140");
  await page.locator("dialog button.primary").click();

  await page.locator(".water button.pour").click();
  await page.locator(".water button.pour").click();
  await page.locator(".water button.pour").click();

  await shot(page, "01-desktop-1366-night-koi.png", { fullPage: true });

  await page.locator('[data-do="daylight"]').first().click();
  await page.waitForTimeout(300);
  await shot(page, "02-desktop-1366-day-koi.png", { fullPage: true });

  await page.locator('[data-do="toggleScene"]').first().click();
  await page.waitForTimeout(300);
  await shot(page, "03-desktop-1366-day-meadow.png", { fullPage: true });

  await page.locator('[data-do="nighttime"]').first().click();
  await page.waitForTimeout(300);
  await shot(page, "04-desktop-1366-night-meadow.png", { fullPage: true });

  // Switch back to Night Koi for feature modals & 1920x1080
  await page.locator('[data-do="toggleScene"]').first().click();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await shot(page, "05-desktop-1920-night-koi.png");
  await page.setViewportSize({ width: 1366, height: 768 });

  // Habit Edit modal
  await page.locator('.tileSlot .tileEdit[data-do="habit"]').first().click();
  await shot(page, "06-modal-habit-edit.png");
  await page.locator("dialog [data-do='close']").first().click();

  // Manage Trackers modal
  await page.locator('[data-do="manageHabits"]').first().click();
  await shot(page, "07-modal-manage-habits.png");
  await page.locator("dialog [data-do='close']").first().click();

  // Custom Focus Timer Settings modal
  await page.locator('[data-do="pomoSettings"]').first().click();
  await shot(page, "08-modal-focus-timer-settings.png");
  await page.locator("dialog [data-do='close']").first().click();

  // Add Book modal + Reading Progress modal + 3D Shelf
  await page.locator('[data-do="shelf"]').first().click();
  await page.locator('[data-do="addBook"]').first().click();
  await shot(page, "09-modal-add-book.png");
  await page.locator("#bookTitleInput").fill("The Art of Stillness");
  await page.locator("#bookAuthorInput").fill("Pico Iyer");
  await page.locator("#bookTotalInput").fill("96");
  await page.locator("dialog button.primary").click();
  await shot(page, "10-bookshelf-3d-stable.png");

  await page.locator('.bookSlot [data-do="book"]').first().click();
  await shot(page, "11-modal-reading-progress-1366.png");
  await page.locator("dialog [data-do='close']").first().click();

  // Settings modal (Sound, PWA & Sign-in/Sync status)
  await page.locator('[data-do="settings"]').first().click();
  await page.locator(".syncSetupDetails summary").click();
  await page.locator("#syncUrlInput").fill(mockUrl);
  await page.locator("#syncKeyInput").fill(MOCK_ANON_KEY);
  await page.locator("#syncSaveConfigBtn").click();
  await shot(page, "12-settings-signin-audio-pwa.png");

  // Sign up & capture synced state inside Settings
  await page.locator("#syncEmailInput").fill("demo@daybloom.app");
  await page.locator("#syncPassInput").fill("secret123");
  await page.locator("#syncSignUpBtn").click();
  const mergeDlg = page.locator("dialog:has(.syncMergeDialog)");
  if (await mergeDlg.isVisible({ timeout: 1500 }).catch(() => false)) {
    await mergeDlg.locator('[data-merge-choice="merge"]').click();
  }
  await page.waitForTimeout(550);
  if (!(await page.locator("dialog[open]").isVisible())) {
    await page.locator('[data-do="settings"]').first().click();
  }
  await shot(page, "13-settings-synced-status.png");

  // Offline status capture
  await ctxDesk.setOffline(true);
  await page.waitForTimeout(250);
  await shot(page, "14-settings-offline-status.png");
  await ctxDesk.setOffline(false);
  await ctxDesk.close();

  // 2. Tablet 768x1024
  const ctxTab = await browser.newContext({ viewport: { width: 768, height: 1024 }, hasTouch: true });
  const tabPage = await ctxTab.newPage();
  await tabPage.goto(BASE);
  await shot(tabPage, "15-tablet-768-night-koi.png");
  await tabPage.locator('[data-do="daylight"]').first().click();
  await tabPage.locator('[data-do="toggleScene"]').first().click();
  await shot(tabPage, "16-tablet-768-day-meadow.png");
  await ctxTab.close();

  // 3. Phone 390x844 across all 4 themes + Week Agenda + More sheet + Book modal
  const ctxMob = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const mobPage = await ctxMob.newPage();
  await mobPage.goto(BASE);
  await shot(mobPage, "17-phone-390-night-koi.png");
  await mobPage.locator('[data-do="daylight"]').first().click();
  await shot(mobPage, "18-phone-390-day-koi.png");
  await mobPage.locator('[data-do="toggleScene"]').first().click();
  await shot(mobPage, "19-phone-390-day-meadow.png");
  await mobPage.locator('[data-do="nighttime"]').first().click();
  await shot(mobPage, "20-phone-390-night-meadow.png");
  await mobPage.locator('[data-do="toggleScene"]').first().click();
  await mobPage.locator('.rail [data-do="week"]').click();
  await shot(mobPage, "21-phone-390-week-agenda.png");
  await mobPage.locator('.rail [data-do="more"]').click();
  await shot(mobPage, "22-phone-390-more-sheet.png");
  await ctxMob.close();

  // 4. Short WebM motion demo: 3D Book shelf & page-turn animation (zero sibling shift)
  const tmpVidDir = path.join(OUT_DIR, "_tmp_vid");
  fs.mkdirSync(tmpVidDir, { recursive: true });
  const ctxBookVid = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: tmpVidDir, size: { width: 1280, height: 720 } },
  });
  const bvPage = await ctxBookVid.newPage();
  await bvPage.goto(BASE);
  await bvPage.locator('[data-do="shelf"]').first().click();
  for (const [t, tot] of [
    ["Dune", "412"],
    ["The Overstory", "502"],
    ["Klara and the Sun", "307"],
  ]) {
    await bvPage.locator('[data-do="addBook"]').first().click();
    await bvPage.locator("#bookTitleInput").fill(t);
    await bvPage.locator("#bookTotalInput").fill(tot);
    await bvPage.locator("dialog button.primary").click();
  }
  await bvPage.waitForTimeout(300);
  const slots = bvPage.locator(".bookSlot");
  await slots.nth(0).hover();
  await bvPage.waitForTimeout(500);
  await slots.nth(1).hover();
  await bvPage.waitForTimeout(500);
  await slots.nth(2).hover();
  await bvPage.waitForTimeout(500);
  await slots.nth(0).locator('[data-do="book"]').click();
  await bvPage.waitForTimeout(450);
  await bvPage.locator('dialog [data-do="pages"]').first().click();
  await bvPage.waitForTimeout(450);
  await bvPage.locator('dialog [data-do="pages"]').nth(1).click();
  await bvPage.waitForTimeout(450);
  const bvPath = await bvPage.video().path();
  await ctxBookVid.close();
  fs.renameSync(bvPath, path.join(OUT_DIR, "demo-book-motion.webm"));

  // 5. Short WebM motion demo: Compositor-isolated Reactive Glass spotlight
  const ctxGlassVid = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: tmpVidDir, size: { width: 1280, height: 720 } },
  });
  const gvPage = await ctxGlassVid.newPage();
  await gvPage.goto(BASE);
  await gvPage.waitForTimeout(300);
  const trackerBox = await gvPage.locator(".tracker").boundingBox();
  if (trackerBox) {
    for (let i = 0; i <= 16; i++) {
      await gvPage.mouse.move(
        trackerBox.x + 40 + ((trackerBox.width - 80) * i) / 16,
        trackerBox.y + 40 + ((trackerBox.height - 80) * (i % 4)) / 3,
        { steps: 4 },
      );
      await gvPage.waitForTimeout(65);
    }
  }
  await gvPage.locator(".water").hover();
  await gvPage.waitForTimeout(450);
  await gvPage.mouse.move(10, 10);
  await gvPage.waitForTimeout(300);
  const gvPath = await gvPage.video().path();
  await ctxGlassVid.close();
  fs.renameSync(gvPath, path.join(OUT_DIR, "demo-reactive-glass.webm"));
  fs.rmSync(tmpVidDir, { recursive: true, force: true });
  console.log("Captured WebM demos successfully.");
} finally {
  await browser.close();
  await mockSrv.close();
}
