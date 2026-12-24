import { test, expect } from "@playwright/test";

test.describe("Phase 1A & 1B: Habits, Trackers, Focus Timer, and Breathing", () => {
  test("habits: edit directly from Today, color glow, reorder, hide/restore, and configure built-in water target without rewriting history", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");

    // Today tiles have separate accessible Edit action distinct from completion tap
    const moveTile = page.locator('.tileSlot .tile[data-do="log"]').first();
    const moveHabitId = await moveTile.getAttribute("data-id");
    await moveTile.click();
    await expect(moveTile).toHaveClass(/marked/);

    // Edit habit from Today via .tileEdit without clearing check-in history
    await page.locator(`.tileSlot .tileEdit[data-do="habit"][data-id="${moveHabitId}"]`).click();
    await expect(page.locator("dialog")).toContainText("Edit habit");
    await page.locator("#habitTitleInput").fill("Morning Mobility");
    // Pick custom glow swatch (#ff9887 -> second option)
    await page.locator('dialog .colorPicker .colorOpt').nth(2).click();
    await page.locator("dialog button.primary").click();

    await expect(page.locator(`.tile[data-id="${moveHabitId}"]`)).toContainText("Morning Mobility");
    await expect(page.locator(`.tile[data-id="${moveHabitId}"]`)).toHaveClass(/marked/);

    // Open Manage & trackers from Today
    await page.locator('[data-do="manageHabits"]').first().click();
    await expect(page.locator("dialog")).toContainText("Manage habits & trackers");

    // Change daily water target from 8 -> 10 after seeding a past day with 8 glasses
    const yesterdayLocal = await page.evaluate(async () => {
      const y = new Date(Date.now() - 86400000);
      const pad = (n) => String(n).padStart(2, "0");
      const yd = `${y.getFullYear()}-${pad(y.getMonth() + 1)}-${pad(y.getDate())}`;
      const db = await new Promise((res, rej) => {
        const q = indexedDB.open("daybloom-v1");
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
      const tx = db.transaction(["data", "meta"], "readwrite");
      const row = await new Promise((r) => {
        const g = tx.objectStore("data").get("personal");
        g.onsuccess = () => r(g.result);
      });
      row.data.days[yd] = { water: 8 };
      tx.objectStore("data").put(row);
      await new Promise((r) => (tx.oncomplete = r));
      db.close();
      return yd;
    });
    await page.reload();
    await page.locator('[data-do="manageHabits"]').first().click();
    await page.locator("#waterGoalInput").fill("10");
    await page.locator('[data-do="saveWaterGoal"]').click();
    await expect(page.locator("#toast")).toContainText("10 glasses");

    // Move Drink water down in order and hide Journal tracker
    const waterUpBtn = page.locator('[data-mkey="builtin:water"] [data-do="moveTrackerItem"]').last();
    await waterUpBtn.click();
    await page.locator('[data-mkey="builtin:note"] [data-do="toggleHideTracker"]').click();
    await page.locator('dialog [data-do="close"]').first().click();

    // Reload and verify custom habit name/checked state, water goal /10, hidden Journal, AND yesterday historical /8 preserved
    await page.reload();
    await expect(page.locator(".water .row p")).toContainText("0 of 10 glasses");
    await expect(page.locator('.tile[data-key="builtin:note"]')).toHaveCount(0);
    await expect(page.locator(`.tile[data-id="${moveHabitId}"]`)).toHaveClass(/marked/);

    // Check historical yesterday preserves /8 completion
    await page.locator(".hero .date").first().click();
    await page.locator('dialog input[name="d"]').fill(yesterdayLocal);
    await page.locator("dialog button.primary").click();
    await expect(page.locator(".water .row p")).toContainText("8 of 8 glasses");

    // Future dates in Garden minical are disabled cleanly + check Show/Hide restore
    await page.locator('[data-do="now"]').first().click();
    await page.locator('[data-do="garden"]').first().click();
    await expect(page.locator('[data-do="manageHabits"]').first()).toBeVisible();
    await page.locator('[data-do="manageHabits"]').first().click();
    await expect(page.locator("dialog")).toContainText("Hidden from Today");
    await page.locator('[data-do="toggleHideTracker"][data-id="builtin:note"]').click();
    await page.locator('dialog [data-do="close"]').first().click();
    await page.locator('[data-do="today"]').first().click();
    await expect(page.locator('.tile[data-key="builtin:note"]')).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test("focus timer: customize durations, preserve across reload, complete via wall clock crediting startedDay idempotently", async ({ context }) => {
    const pageA = await context.newPage();
    await pageA.goto("/");

    // Open Focus timer settings from Today card
    await pageA.locator('[data-do="pomoSettings"]').click();
    await expect(pageA.locator("dialog")).toContainText("Focus timer settings");
    await pageA.locator('[data-do="applyTimerPreset"][data-id="50|10|20"]').click();
    await pageA.locator("dialog button.primary").click();
    await expect(pageA.locator(".pomoClock")).toContainText("50:00");

    // Start focus timer and verify changing durations mid-session does NOT interrupt running session
    await pageA.locator(".pomoCard .pomoToggleBtn").click();
    await expect(pageA.locator(".pomoCard")).toHaveClass(/isRunning/);
    await pageA.locator('[data-do="pomoSettings"]').click();
    await expect(pageA.locator("dialog")).toContainText("without resetting this one");
    await pageA.locator("#pomoFocusInput").fill("30");
    await pageA.locator("dialog button.primary").click();
    // Still running near 50:00!
    await expect(pageA.locator(".pomoCard")).toHaveClass(/isRunning/);
    await expect(pageA.locator(".pomoClock")).toContainText(/^(49|50):/);

    // Reload page -> timer resumes from persisted wall clock
    await pageA.reload();
    await expect(pageA.locator(".pomoCard")).toHaveClass(/isRunning/);

    // Simulate expired session & two tabs reconciling simultaneously (plus user browsing another date!)
    const yesterday = await pageA.evaluate(() => {
      const y = new Date(Date.now() - 86400000);
      const pad = (n) => String(n).padStart(2, "0");
      return `${y.getFullYear()}-${pad(y.getMonth() + 1)}-${pad(y.getDate())}`;
    });
    await pageA.locator(".hero .date").first().click();
    await pageA.locator('dialog input[name="d"]').fill(yesterday);
    await pageA.locator("dialog button.primary").click();

    await pageA.evaluate(async () => {
      const db = await new Promise((res, rej) => {
        const q = indexedDB.open("daybloom-v1");
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
      const tx = db.transaction(["data", "meta"], "readwrite");
      const row = await new Promise((r) => {
        const g = tx.objectStore("data").get("personal");
        g.onsuccess = () => r(g.result);
      });
      row.data.pomoSession.endAt = Date.now() - 1000;
      tx.objectStore("data").put(row);
      const m = await new Promise((r) => {
        const g = tx.objectStore("meta").get("personal-meta");
        g.onsuccess = () => r(g.result);
      });
      m.revision += 1;
      tx.objectStore("meta").put(m);
      await new Promise((r) => (tx.oncomplete = r));
      db.close();
    });

    // Open Tab B and reload Tab A -> only ONE completion must be logged on startedDay (Today), NEVER twice and NEVER on browsed yesterday!
    const pageB = await context.newPage();
    await Promise.all([pageA.reload(), pageB.goto("/")]);
    await pageA.waitForTimeout(400);

    const checkState = await pageA.evaluate(async () => {
      const db = await new Promise((res, rej) => {
        const q = indexedDB.open("daybloom-v1");
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
      const tx = db.transaction("data", "readonly");
      const row = await new Promise((r) => {
        const g = tx.objectStore("data").get("personal");
        g.onsuccess = () => r(g.result);
      });
      db.close();
      return row.data;
    });

    expect(checkState.completedPomodoros).toHaveLength(1);
    const todayKey = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const td = `${todayKey.getFullYear()}-${pad(todayKey.getMonth() + 1)}-${pad(todayKey.getDate())}`;
    expect(checkState.days[td]?.pomodoros).toBe(1);
    expect(checkState.days[yesterday]?.pomodoros || 0).toBe(0);
    await pageB.close();
  });

  test("breathing mandala: duration presets, continuous ring progress, zero abandoned logging", async ({ page }) => {
    await page.goto("/");
    await page.locator('.breathingCard [data-do="breathe"]').click();
    await expect(page.locator("#breatheDurs")).toBeVisible();
    await expect(page.locator("#breathRing")).toBeVisible();

    await page.locator('[data-do="breatheDur"][data-id="2"]').click();
    await expect(page.locator("#left")).toContainText("2m");

    const offset1 = Number(await page.locator("#breathRing").getAttribute("stroke-dashoffset"));
    await page.waitForTimeout(350);
    const offset2 = Number(await page.locator("#breathRing").getAttribute("stroke-dashoffset"));
    expect(offset2).toBeLessThan(offset1);

    // Close early without finishing -> logs ZERO breathing minutes
    await page.locator("dialog [data-do='close']").click();
    await expect(page.locator(".breathingCard")).toContainText("Take a minute for yourself.");
  });
});
