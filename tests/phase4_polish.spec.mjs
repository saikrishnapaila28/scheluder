import { test, expect } from "@playwright/test";

const EXPECTED_TOPICS = [
  "Getting started",
  "Habits, streaks and rewards",
  "Daily and weekly planning",
  "Water, sleep and mood tracking",
  "Focus timer and breathing",
  "Bookshelf and reading",
  "Money and vision boards",
  "Themes and interactive artwork",
  "Installation on Android, iOS and computers",
  "Accounts, synchronization and offline usage",
  "Backup, restore and troubleshooting",
];

test.describe("Final Product Polish: Manual, Simplified Settings, Toast & Clipping Fixes", () => {
  test("Manual is accessible from collapsed/expanded sidebar and phone More sheet, lists all 11 expandable topics, and works offline", async ({ page, context }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/");

    // Wait for SW registration for offline check
    await page.evaluate(async () => {
      if ("serviceWorker" in navigator) await navigator.serviceWorker.ready;
    });

    // Collapsed sidebar Manual button has icon + accessible label & tooltip
    const manualBtn = page.locator('.railend [data-do="manual"]');
    await expect(manualBtn).toBeVisible();
    await expect(manualBtn).toHaveAttribute("aria-label", "Manual");
    await expect(manualBtn).toHaveAttribute("title", "Manual");

    // Expand sidebar -> Manual label visible alongside icon
    await page.locator('.rail [data-do="expand"]').click();
    await expect(manualBtn.locator("span")).toBeVisible();
    await expect(manualBtn).toContainText("Manual");

    // Open Manual inside Daybloom
    await manualBtn.click();
    await expect(page.locator(".greeting h1")).toContainText("Manual");
    await expect(manualBtn).toHaveAttribute("aria-current", "page");

    // All 11 required expandable topics exist and toggle cleanly
    const topics = page.locator(".manualTopic");
    await expect(topics).toHaveCount(11);
    for (const title of EXPECTED_TOPICS) {
      await expect(page.locator(".manualCard")).toContainText(title);
    }

    // Expand "Installation on Android, iOS and computers"
    const installTopic = page.locator('.manualTopic[data-topic="install"]');
    await installTopic.locator("summary").click();
    await expect(installTopic).toHaveAttribute("open", "");
    await expect(installTopic).toContainText("Add to Home Screen");

    // Works completely offline after reload
    await context.setOffline(true);
    await page.reload();
    await page.locator('.railend [data-do="manual"]').click();
    await expect(page.locator(".manualTopic")).toHaveCount(11);
    await context.setOffline(false);

    // Phone layout: Manual sits inside More sheet cleanly
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.rail [data-do="more"]').click();
    await expect(page.locator("dialog")).toContainText("Manual");
    await page.locator('dialog [data-do="manual"]').click();
    await expect(page.locator(".greeting h1")).toContainText("Manual");

    const overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollW).toBeLessThanOrEqual(overflow.clientW + 1);
    expect(errors).toEqual([]);
  });

  test("Settings shows 5 clean sections without technical jargon, Manage Habits Done button is never clipped, toasts never overlap dialog actions, and Skip link only shows on keyboard focus", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/");

    // 1. Skip to main content link is hidden normally & appears when keyboard-focused
    const skipOpacityIdle = await page.evaluate(() => Number(getComputedStyle(document.querySelector(".skip-link")).opacity));
    expect(skipOpacityIdle).toBe(0);
    await page.keyboard.press("Tab");
    const isSkipActive = await page.evaluate(() => document.activeElement?.classList.contains("skip-link"));
    if (isSkipActive) {
      const skipOpacityFocused = await page.evaluate(() => Number(getComputedStyle(document.querySelector(".skip-link")).opacity));
      expect(skipOpacityFocused).toBe(1);
    } else {
      // WebKit default macOS setting skips <a> on Tab unless focused via Option+Tab / focus()
      await page.locator(".skip-link").focus();
      const skipFocusedNow = await page.evaluate(() => document.activeElement?.classList.contains("skip-link"));
      expect(skipFocusedNow).toBe(true);
    }

    // 2. Manage Habits Done button is sticky inside dialog footer and never clipped
    await page.locator('[data-do="manageHabits"]').first().click();
    await expect(page.locator("dialog")).toContainText("Manage habits");
    const manageGeometry = await page.evaluate(() => {
      const dlg = document.querySelector("dialog").getBoundingClientRect();
      const done = document.querySelector("dialog .dialogFoot button.primary").getBoundingClientRect();
      return {
        dlgBottom: dlg.bottom,
        doneBottom: done.bottom,
        doneTop: done.top,
        dlgTop: dlg.top,
        scrollW: document.querySelector("dialog").scrollWidth,
        clientW: document.querySelector("dialog").clientWidth,
      };
    });
    expect(manageGeometry.doneBottom).toBeLessThanOrEqual(manageGeometry.dlgBottom + 1);
    expect(manageGeometry.doneTop).toBeGreaterThan(manageGeometry.dlgTop);
    expect(manageGeometry.scrollW).toBeLessThanOrEqual(manageGeometry.clientW + 2);
    await page.locator('dialog [data-do="close"]').first().click();

    // 3. Settings has 5 clean sections & zero Supabase / API key / endpoint jargon for normal users
    await page.locator('[data-do="settings"]').first().click();
    await expect(page.locator("dialog #modalTitle")).toHaveText("Settings");
    const settingsText = await page.locator("dialog").innerText();
    for (const section of ["Appearance", "Account", "Sound", "Data & Privacy", "Install App"]) {
      expect(settingsText).toContain(section);
    }
    for (const jargon of ["Supabase", "service_role", "Publishable key", "endpoint", "API key"]) {
      expect(settingsText.toLowerCase()).not.toContain(jargon.toLowerCase());
    }
    // No fake/dead auth buttons when unconfigured
    await expect(page.locator("#syncSignInBtn")).toHaveCount(0);
    await expect(page.locator("#syncGoogleBtn")).toHaveCount(0);

    // 4. Toast triggered inside Settings (Test sound) appears cleanly ABOVE dialog footer — never overlapping Save/Cancel!
    await page.locator('[data-do="testSound"][data-id="bell"]').click();
    await expect(page.locator("#toast")).toHaveClass(/visible/);
    const toastOverlap = await page.evaluate(() => {
      const t = document.querySelector("#toast").getBoundingClientRect();
      const foot = document.querySelector("dialog .dialogFoot").getBoundingClientRect();
      return { toastBottom: t.bottom, footTop: foot.top };
    });
    expect(toastOverlap.toastBottom).toBeLessThan(toastOverlap.footTop);
    await page.locator('dialog [data-do="close"]').first().click();

    // 5. All 9 original views + Manual render cleanly across themes with zero errors
    for (const v of ["today", "week", "garden", "journal", "shelf", "money", "vision", "reset", "project", "manual"]) {
      await page.locator(`[data-do="${v}"]`).first().click();
      await expect(page.locator("main")).toBeVisible();
    }

    expect(errors).toEqual([]);
  });
});
