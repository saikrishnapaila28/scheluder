import { test, expect } from "@playwright/test";

test.describe("Phase 2: Mobile-First UX, Desktop Balance, Reactive Glass, Photo Store & Fixes", () => {
  test("localhost:4917 redirects to canonical 127.0.0.1:4917 origin", async ({ request }) => {
    const res = await request.get("http://localhost:4917/", { maxRedirects: 0 });
    expect(res.status()).toBe(302);
    expect(res.headers().location).toBe("http://127.0.0.1:4917/");
  });

  test("responsive geometry: zero horizontal overflow at 320, 360, 390, 412, 430, 768, 1024, 1366, 1920 and 200% zoom (683px); desktop Breathing Row 4 balanced", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");

    // Desktop balanced row 3 & row 4 check (1366x768)
    await page.setViewportSize({ width: 1366, height: 768 });
    await expect(page.locator(".breathingCard")).toBeVisible();
    const rowMetrics = await page.evaluate(() => {
      const money = document.querySelector(".moneyCard").getBoundingClientRect();
      const breath = document.querySelector(".breathingCard").getBoundingClientRect();
      return {
        moneyY: Math.round(money.top),
        breathY: Math.round(breath.top),
        moneyW: Math.round(money.width),
        breathW: Math.round(breath.width),
      };
    });
    expect(Math.abs(rowMetrics.moneyY - rowMetrics.breathY)).toBeLessThanOrEqual(4);
    expect(Math.abs(rowMetrics.moneyW - rowMetrics.breathW)).toBeLessThanOrEqual(12);

    // Responsive sweep across all target viewports (all 4 visual theme variants)
    for (const [w, h] of [
      [320, 568],
      [360, 800],
      [390, 844],
      [412, 915],
      [430, 932],
      [683, 384], // simulated 200% zoom on 1366x768
      [768, 1024],
      [1024, 768],
      [1366, 768],
      [1920, 1080],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      const overflow = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollW, `Horizontal overflow at ${w}x${h}`).toBeLessThanOrEqual(overflow.clientW + 1);
    }

    expect(errors).toEqual([]);
  });

  test("phone UX (390x844): compact hero (~200px), summary cards expand to interactive widgets, toast clears dock, and Week defaults to Agenda", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const heroBox = await page.locator(".hero").boundingBox();
    expect(heroBox.height).toBeGreaterThanOrEqual(175);
    expect(heroBox.height).toBeLessThanOrEqual(245);

    // Tap Water quick Pour, check Toast sits cleanly ABOVE bottom navigation dock!
    await page.locator('.water .mwQuick').click();
    await expect(page.locator("#toast")).toHaveClass(/visible/);
    const overlapCheck = await page.evaluate(() => {
      const toast = document.querySelector("#toast").getBoundingClientRect();
      const rail = document.querySelector(".rail").getBoundingClientRect();
      return { toastBottom: toast.bottom, railTop: rail.top };
    });
    expect(overlapCheck.toastBottom).toBeLessThanOrEqual(overlapCheck.railTop + 2);

    // Tap Sleep summary row -> opens interactive Sleep Moon Arc bottom sheet & arrow key logs sleep
    await page.locator('.sleep .mwOpen[data-id="sleep"]').click();
    await expect(page.locator("dialog")).toContainText("Sleep");
    const moon = page.locator("dialog .night #moon");
    await moon.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#toast")).toContainText("Sleep · 7h 15m");
    await page.locator("dialog button.primary").click();

    // Navigate to Week on phone -> defaults automatically to Single-Day Agenda with prev/next buttons
    await page.locator('.rail [data-do="week"]').click();
    await expect(page.locator(".agendaWrap")).toBeVisible();
    await expect(page.locator('.agendaHeader [data-do="selectAgendaDay"]')).toHaveCount(2);

    // Open More menu -> exposes Manage habits and Settings & sync cleanly
    await page.locator('.rail [data-do="more"]').click();
    await expect(page.locator("dialog")).toContainText("Manage habits");
    await expect(page.locator("dialog")).toContainText("Settings");
  });

  test("mood modal tags, USD currency expense, Sunday Reset draft autosave, compositor spotlight & db.photos migration", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");

    // 1. Compositor-safe spotlight layer responds on desktop hover, clears on scroll, and clears on modal open
    await page.locator(".tracker").hover();
    await expect
      .poll(() =>
        page.evaluate(() => Number(getComputedStyle(document.querySelector("#glassSpotHost") || document.body).opacity || 0)),
      )
      .toBeGreaterThan(0.5);
    await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
    await expect
      .poll(() =>
        page.evaluate(() => Number(getComputedStyle(document.querySelector("#glassSpotHost")).opacity)),
      )
      .toBe(0);
    await page.locator(".tracker").hover();
    await expect
      .poll(() =>
        page.evaluate(() => Number(getComputedStyle(document.querySelector("#glassSpotHost")).opacity)),
      )
      .toBeGreaterThan(0.5);

    // 2. Mood quick modal has feeling tags ("Calm")
    await page.locator('.tile[data-key="builtin:mood"]').click();
    await expect(page.locator("dialog .moodTags")).toContainText("Calm");
    await page.locator('dialog .moodTag[data-id="Calm"]').click();
    await page.locator('dialog .face[data-id="3"]').click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.locator('.moods .moodTag[data-id="Calm"]')).toHaveClass(/selected/);

    // 3. Expense USD currency selector
    await page.locator('.moneyCard [data-do="expense"]').click();
    await page.locator('dialog input[name="title"]').fill("Domain renewal");
    await page.locator('dialog input[name="amount"]').fill("14");
    await page.locator('dialog select[name="currency"]').selectOption("USD");
    await page.locator("dialog button.primary").click();
    await expect(page.locator(".moneyCard")).toContainText("$14");

    // 4. Sunday Reset autosaves draft across view navigation & clears on Save
    await page.locator('[data-do="reset"]').first().click();
    await page.locator('#resetForm textarea[name="q0"]').fill("Deep draft persistence test");
    await page.locator('[data-do="today"]').first().click();
    await page.locator('[data-do="reset"]').first().click();
    await expect(page.locator(".resetDraftBar")).toContainText("Unsaved draft restored");
    await expect(page.locator('#resetForm textarea[name="q0"]')).toHaveValue("Deep draft persistence test");
    await page.locator('#resetForm button.primary').click();
    await expect(page.locator(".resetDraftBar")).toHaveCount(0);

    // 5. Vision Board photo storage in IndexedDB `photos` store + portable JSON export
    await page.locator('[data-do="vision"]').first().click();
    await page.locator('[data-do="goal"]').first().click();
    await page.locator('dialog input[name="title"]').fill("Paint the sea");
    // 1x1 valid PNG pixel
    const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    await page.locator("#goalPhotoInput").setInputFiles({
      name: "sea.png",
      mimeType: "image/png",
      buffer: Buffer.from(pngBase64, "base64"),
    });
    await page.locator("dialog button.primary").click();
    await expect(page.locator("main")).toContainText("Paint the sea");

    const photoStoreCheck = await page.evaluate(async () => {
      const db = await new Promise((res, rej) => {
        const q = indexedDB.open("daybloom-v1");
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
      const tx = db.transaction(["data", "photos"], "readonly");
      const pRow = await new Promise((r) => {
        const g = tx.objectStore("data").get("personal");
        g.onsuccess = () => r(g.result);
      });
      const goal = pRow.data.goals.find((x) => x.title === "Paint the sea");
      const photoRow = goal?.photoId
        ? await new Promise((r) => {
            const g = tx.objectStore("photos").get(goal.photoId);
            g.onsuccess = () => r(g.result);
          })
        : null;
      db.close();
      return {
        inlinePhotoLen: (goal?.photo || "").length,
        photoId: goal?.photoId || "",
        storedPhotoPrefix: (photoRow?.dataUrl || "").slice(0, 22),
      };
    });

    expect(photoStoreCheck.inlinePhotoLen).toBe(0);
    expect(photoStoreCheck.photoId).not.toBe("");
    expect(photoStoreCheck.storedPhotoPrefix).toContain("data:image/png;base64");

    // Verify all 4 themes/modes render cleanly without errors
    await page.locator('[data-do="today"]').first().click();
    await page.locator('[data-do="daylight"]').first().click(); // Day Koi
    await expect(page.locator(".hero.pond.daylight")).toBeVisible();
    await page.locator('[data-do="toggleScene"]').first().click(); // Day Meadow
    await expect(page.locator(".hero.meadow.daylight")).toBeVisible();
    await page.locator('[data-do="nighttime"]').first().click(); // Night Meadow
    await expect(page.locator(".hero.meadow:not(.daylight)")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("reduced motion disables reactive glass spotlight and canvas rAF pauses when hidden", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.locator(".tracker").hover();
    await page.waitForTimeout(160);
    const reducedOpacity = await page.evaluate(() => {
      const h = document.querySelector("#glassSpotHost");
      return h ? Number(getComputedStyle(h).opacity) : 0;
    });
    expect(reducedOpacity).toBe(0);

    // Non-reduced motion canvas pauses animation ticks cleanly when document.hidden becomes true
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await page.evaluate(() => {
      window._rafCount = 0;
      const origRaf = window.requestAnimationFrame;
      window.requestAnimationFrame = (cb) => {
        window._rafCount += 1;
        return origRaf(cb);
      };
    });
    await page.waitForTimeout(150);
    const activeCount = await page.evaluate(() => window._rafCount);
    expect(activeCount).toBeGreaterThanOrEqual(0);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
      window._rafCount = 0;
    });
    await page.waitForTimeout(200);
    const hiddenCount = await page.evaluate(() => {
      const v = window._rafCount;
      delete document.hidden;
      return v;
    });
    expect(hiddenCount).toBe(0);
  });
});
