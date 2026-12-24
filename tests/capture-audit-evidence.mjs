import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createMockSupabaseServer, MOCK_ANON_KEY } from "./mock-supabase-server.mjs";

const OUT_DIR = path.resolve("AUDIT_PACK_V3/SCREENSHOTS");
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
  // 1. Desktop 1366x768 & 1920x1080 across all 4 theme variants + Manual + clean Settings + Manage Habits
  const ctxDesk = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctxDesk.newPage();
  await page.goto(BASE);

  // Add realistic synthetic entries (a book + 3 glasses of water)
  await page.locator('[data-do="addBook"]').first().click();
  await page.locator("#bookTitleInput").fill("Atomic Habits");
  await page.locator("#bookAuthorInput").fill("James Clear");
  await page.locator("#bookTotalInput").fill("320");
  await page.locator("#bookPageInput").fill("140");
  await page.locator("dialog button.primary").click();

  await page.locator(".water button.pour").click();
  await page.locator(".water button.pour").click();
  await page.locator(".water button.pour").click();
  await page.waitForTimeout(3800); // let transient toast fade cleanly for serene full-page capture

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

  // Switch back to Night Koi for 1920x1080, Manual, and modals
  await page.locator('[data-do="toggleScene"]').first().click();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await shot(page, "05-desktop-1920-night-koi.png");
  await page.setViewportSize({ width: 1366, height: 768 });

  // New Integrated Manual (expanded sidebar + Manual view)
  await page.locator('.rail [data-do="expand"]').click();
  await page.locator('.railend [data-do="manual"]').click();
  await shot(page, "06-desktop-manual-night-koi.png");
  await page.locator('[data-do="daylight"]').first().click();
  await shot(page, "07-desktop-manual-day-koi.png");
  await page.locator('[data-do="nighttime"]').first().click();
  await page.locator('.rail [data-do="expand"]').click(); // collapse sidebar back

  // Major Views: Week, Habits/Garden, Journal, Bookshelf, Money, Vision, Give it a year
  await page.locator('[data-do="week"]').first().click();
  await shot(page, "08-desktop-week.png");
  await page.locator('[data-do="garden"]').first().click();
  await shot(page, "09-desktop-habits.png");
  await page.locator('[data-do="shelf"]').first().click();
  await shot(page, "10-desktop-bookshelf.png");
  await page.locator('[data-do="project"]').first().click();
  await shot(page, "11-desktop-give-it-a-year.png");

  // Manage Habits modal (sticky Done footer, zero clipping!)
  await page.locator('[data-do="today"]').first().click();
  await page.locator('[data-do="manageHabits"]').first().click();
  await shot(page, "12-modal-manage-habits-clean.png");
  await page.locator("dialog [data-do='close']").first().click();

  // Simplified Settings (unconfigured: clean Local only, zero developer jargon) + Toast above dialog!
  await page.locator('[data-do="settings"]').first().click();
  await page.locator('[data-do="testSound"][data-id="bell"]').click();
  await shot(page, "13-settings-clean-toast-top.png");
  await page.locator("dialog [data-do='close']").first().click();

  // Configured Account UI (ordinary user view: Sign in / Create account / Continue with Google)
  await page.evaluate(
    async ({ url, key }) => {
      await window.__daybloom.sync.saveRuntimeConfig({ supabaseUrl: url, supabaseAnonKey: key });
    },
    { url: mockUrl, key: MOCK_ANON_KEY },
  );
  await page.locator('[data-do="settings"]').first().click();
  await shot(page, "14-settings-account-configured.png");

  // Sign up & capture clean signed-in Account status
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
  await shot(page, "15-settings-account-signed-in.png");
  await ctxDesk.close();

  // 2. Tablet 768x1024 (Today + Manual)
  const ctxTab = await browser.newContext({ viewport: { width: 768, height: 1024 }, hasTouch: true });
  const tabPage = await ctxTab.newPage();
  await tabPage.goto(BASE);
  await shot(tabPage, "16-tablet-768-night-koi.png");
  await tabPage.locator('.railend [data-do="manual"]').click();
  await shot(tabPage, "17-tablet-768-manual.png");
  await ctxTab.close();

  // 3. Phone 390x844 (Night Koi, Day Koi, Day Meadow, More Sheet with Manual, Phone Manual, Phone Manage Habits)
  const ctxMob = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const mobPage = await ctxMob.newPage();
  await mobPage.goto(BASE);
  await shot(mobPage, "18-phone-390-night-koi.png");
  await mobPage.locator('[data-do="daylight"]').first().click();
  await shot(mobPage, "19-phone-390-day-koi.png");
  await mobPage.locator('[data-do="toggleScene"]').first().click();
  await shot(mobPage, "20-phone-390-day-meadow.png");
  await mobPage.locator('[data-do="nighttime"]').first().click();
  await mobPage.locator('[data-do="toggleScene"]').first().click();
  await mobPage.locator('.rail [data-do="more"]').click();
  await shot(mobPage, "21-phone-390-more-with-manual.png");
  await mobPage.locator('dialog [data-do="manual"]').click();
  await shot(mobPage, "22-phone-390-manual.png");
  await mobPage.locator('.rail [data-do="today"]').click();
  await mobPage.locator('[data-do="manageHabits"]').first().click();
  await shot(mobPage, "23-phone-390-manage-habits.png");
  await ctxMob.close();

  console.log("Captured all 23 final polish screenshots successfully.");
} finally {
  await browser.close();
  await mockSrv.close();
}
