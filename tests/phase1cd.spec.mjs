import { test, expect } from "@playwright/test";

test.describe("Phase 1C & 1D: AudioManager, Edit Habit Polish, Add Book, Reading Progress, and Zero-Shift 3D Shelf", () => {
  test("edit habit modal has zero horizontal overflow and custom frosted toggle switch works", async ({ page }) => {
    await page.goto("/");
    const editBtn = page.locator('.tileSlot .tileEdit[data-do="habit"]').first();
    await editBtn.click();
    await expect(page.locator("dialog")).toBeVisible();

    const metrics = await page.evaluate(() => {
      const dlg = document.querySelector("dialog");
      const body = document.querySelector("dialog .dialogBody");
      const foot = document.querySelector("dialog .dialogFoot");
      return {
        dlgScrollW: dlg.scrollWidth,
        dlgClientW: dlg.clientWidth,
        bodyScrollW: body ? body.scrollWidth : 0,
        bodyClientW: body ? body.clientWidth : 0,
        footBottom: foot ? foot.getBoundingClientRect().bottom : 0,
        vh: window.innerHeight,
      };
    });
    expect(metrics.dlgScrollW).toBeLessThanOrEqual(metrics.dlgClientW + 1);
    expect(metrics.bodyScrollW).toBeLessThanOrEqual(metrics.bodyClientW + 1);
    expect(metrics.footBottom).toBeLessThanOrEqual(metrics.vh);

    await page.locator('dialog .toggleCard').click();
    await page.locator('dialog button.primary').click();
    // Should be hidden on Today without deleting history
    await expect(page.locator("dialog")).not.toBeVisible();
  });

  test("audio manager: settings persist, global mute respected, no console errors or fake music controls", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await page.goto("/");

    // Toggle Focus sound button cleanly
    const pomoMute = page.locator('[data-do="pomoSound"]');
    await pomoMute.click();
    await expect(page.locator("#toast")).toContainText("muted");

    // Open Settings -> Sound (zero fake ambience/music controls in Settings)
    await page.locator('[data-do="settings"]').first().click();
    await expect(page.locator(".audioSettingBox")).toContainText("Master mute");
    await expect(page.locator(".audioSettingBox")).not.toContainText("Ambience");

    // Test chime preview & adjust volume + enable master mute
    await page.locator('[data-do="testSound"][data-id="bell"]').click();
    await expect(page.locator("#toast")).toContainText(/Previewed Focus chime|Audio blocked/);

    await page.locator('.toggleCard:has(#audMasterMute)').click();
    await page.locator("#audVolume").fill("45");
    await page.locator("#audVolume").dispatchEvent("change");
    await page.locator('dialog button.primary[type="submit"]').click();

    await page.reload();
    await page.locator('[data-do="settings"]').first().click();
    await expect(page.locator("#audMasterMute")).toBeChecked();
    await expect(page.locator("#audioVolLabel")).toContainText("45%");
    await page.locator("dialog [data-do='close']").first().click();

    // Switch to Meadow scene and tap Meadow cat while master mute active (no crash/error)
    await page.locator('[data-do="toggleScene"]').click();
    await page.locator(".meadowCat").click();
    await expect(page.locator(".meadowCat .catBubble")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("books: Add book validation, no overflow/clipping on 1366x768 & phone, active read switcher, and zero sibling shift in 3D shelf", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");

    // Add first book from Today empty card
    await page.locator('.reading [data-do="addBook"]').first().click();
    await expect(page.locator("dialog")).toContainText("Add book");

    // Test inline validation: submit empty -> error shown, modal stays open!
    await page.locator("dialog button.primary").click();
    await expect(page.locator("#bookFormError")).toContainText("Enter a book title");
    await expect(page.locator("dialog")).toBeVisible();

    // Fill invalid current page > total -> error shown inline, preserves values!
    await page.locator("#bookTitleInput").fill("Piranesi");
    await page.locator("#bookTotalInput").fill("245");
    await page.locator("#bookPageInput").fill("300");
    await page.locator("dialog button.primary").click();
    await expect(page.locator("#bookFormError")).toContainText("cannot exceed total pages");
    await expect(page.locator("dialog")).toBeVisible();

    // Fix page to 15 and save
    await page.locator("#bookPageInput").fill("15");
    await page.locator("dialog button.primary").click();
    await expect(page.locator("#toast")).toContainText("Piranesi");
    await expect(page.locator(".reading")).toContainText("Piranesi");

    // Navigate to Bookshelf, add a second book
    await page.locator('[data-do="shelf"]').first().click();
    await page.locator('[data-do="addBook"]').first().click();
    await page.locator("#bookTitleInput").fill("Dune");
    await page.locator("#bookAuthorInput").fill("Frank Herbert");
    await page.locator("#bookTotalInput").fill("412");
    await page.locator("#bookPageInput").fill("0");
    await page.locator("dialog button.primary").click();

    // Verify 3D bookshelf has zero horizontal sibling shifting when hovering book #1!
    const slots = page.locator(".shelf3d .bookSlot");
    await expect(slots).toHaveCount(2);
    const secondBefore = await slots.nth(1).boundingBox();
    await slots.nth(0).hover();
    await page.waitForTimeout(420);
    const secondAfter = await slots.nth(1).boundingBox();
    expect(Math.abs(secondAfter.x - secondBefore.x)).toBeLessThanOrEqual(1);

    // Open Reading progress modal on Dune at 1366x768 -> zero horizontal overflow, Save & Delete fully visible above viewport bottom!
    await slots.nth(1).click();
    await expect(page.locator("dialog")).toContainText("Reading progress");

    const bookDlgMetrics = await page.evaluate(() => {
      const dlg = document.querySelector("dialog");
      const saveBtn = document.querySelector("dialog button.primary");
      const delBtn = document.querySelector('dialog [data-do="deleteBooks"]');
      return {
        dlgScrollW: dlg.scrollWidth,
        dlgClientW: dlg.clientWidth,
        saveBottom: saveBtn.getBoundingClientRect().bottom,
        delBottom: delBtn.getBoundingClientRect().bottom,
        vh: window.innerHeight,
      };
    });
    expect(bookDlgMetrics.dlgScrollW).toBeLessThanOrEqual(bookDlgMetrics.dlgClientW + 1);
    expect(bookDlgMetrics.saveBottom).toBeLessThanOrEqual(bookDlgMetrics.vh);
    expect(bookDlgMetrics.delBottom).toBeLessThanOrEqual(bookDlgMetrics.vh);

    // Quick +10 increment updates page count & 3D readout; Set as current read switches active read on Today!
    await page.locator('[data-do="pages"][data-id="10"]').click();
    await expect(page.locator(".flipbook .bookCount")).toContainText("10 / 412 pages");
    await page.locator('dialog [data-do="setActiveBook"]').click();
    await expect(page.locator("dialog .bookCurrentBadge")).toBeVisible();
    await page.locator("dialog button.primary").click();

    await page.locator('[data-do="today"]').first().click();
    await expect(page.locator(".reading")).toContainText("Dune");
    await expect(page.locator(".reading")).toContainText("10 of 412 pages");

    // Verify phone 390x844 editBook bottom-sheet fit without overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".reading .book").click();
    await expect(page.locator("dialog")).toBeVisible();
    const phoneMetrics = await page.evaluate(() => {
      const dlg = document.querySelector("dialog");
      const saveBtn = document.querySelector("dialog button.primary");
      return {
        dlgScrollW: dlg.scrollWidth,
        dlgClientW: dlg.clientWidth,
        saveBottom: saveBtn.getBoundingClientRect().bottom,
        vh: window.innerHeight,
      };
    });
    expect(phoneMetrics.dlgScrollW).toBeLessThanOrEqual(phoneMetrics.dlgClientW + 1);
    expect(phoneMetrics.saveBottom).toBeLessThanOrEqual(phoneMetrics.vh);

    expect(errors).toEqual([]);
  });
});
