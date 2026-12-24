import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const legacyFixture = JSON.parse(
  fs.readFileSync(path.resolve("tests/fixtures/legacy-no-flower.json"), "utf8"),
);

test.describe("Phase 0: Data safety, migration, cross-tab concurrency, and scoped undo", () => {
  test("fresh load creates schema v2 without runtime errors", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto("/");
    await expect(page.locator(".greeting h1")).toBeVisible();

    const dbMeta = await page.evaluate(async () => {
      const req = indexedDB.open("daybloom-v1");
      const db = await new Promise((res, rej) => {
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      const storeNames = [...db.objectStoreNames];
      const tx = db.transaction(["data", "meta"], "readonly");
      const dataRow = await new Promise((r) => {
        const q = tx.objectStore("data").get("personal");
        q.onsuccess = () => r(q.result);
      });
      const metaRow = await new Promise((r) => {
        const q = tx.objectStore("meta").get("personal-meta");
        q.onsuccess = () => r(q.result);
      });
      db.close();
      return { storeNames, dataRow, metaRow };
    });

    expect(errors).toEqual([]);
    expect(dbMeta.storeNames).toEqual(
      expect.arrayContaining(["data", "meta", "outbox", "photos"]),
    );
    expect(dbMeta.dataRow?.data?.schemaVersion).toBe(2);
    expect(dbMeta.metaRow?.revision).toBeGreaterThanOrEqual(1);
  });

  test("existing v1 IndexedDB upgrades cleanly to v2 without losing data", async ({ page }) => {
    // Populate IndexedDB with old version 1 before loading app
    await page.goto("about:blank");
    await page.route("**/seed-v1.html", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>seed</title>" }),
    );
    await page.goto("http://127.0.0.1:4917/seed-v1.html");
    await page.evaluate(async (legacy) => {
      await new Promise((res, rej) => {
        const del = indexedDB.deleteDatabase("daybloom-v1");
        del.onsuccess = () => res();
        del.onerror = () => rej(del.error);
      });
      const db = await new Promise((res, rej) => {
        const req = indexedDB.open("daybloom-v1", 10);
        req.onupgradeneeded = () => {
          req.result.createObjectStore("data", { keyPath: "id" });
        };
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      const tx = db.transaction("data", "readwrite");
      tx.objectStore("data").put({ id: "personal", data: legacy });
      await new Promise((res, rej) => {
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    }, legacyFixture);

    // Load real app over existing v1 DB
    await page.unroute("**/seed-v1.html");
    await page.goto("/");
    await expect(page.locator(".greeting h1")).toContainText("Fixture Legacy");

    // Verify legacy habit (no flower field) rendered & Journal didn't crash even with quirky tags
    await page.locator('[data-do="garden"]').first().click();
    await expect(page.locator(".grid")).toContainText("Evening walk");
  });

  test("legacy backup restore saves pre-restore snapshot and is reversible via Undo and Revert", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".greeting h1")).toContainText("Sai");

    // Export or verify original user data exists; add a real task first
    await page.locator('[data-do="quick"]').first().click();
    await page.locator("#capture input").fill("Original browser task");
    await page.locator("#capture .add").click();
    await expect(page.locator(".tasks")).toContainText("Original browser task");

    // Open Settings -> Restore legacy fixture
    await page.locator('[data-do="settings"]').first().click();
    const fileInput = page.locator("#restore");
    await fileInput.setInputFiles("tests/fixtures/legacy-no-flower.json");

    // Confirm replacement modal appears with safety summary
    await expect(page.locator("dialog")).toContainText("Restore backup?");
    await expect(page.locator("dialog")).toContainText("Fixture Legacy");
    await page.locator("dialog .primary").click();

    await expect(page.locator(".greeting h1")).toContainText("Fixture Legacy");

    // Undo toast reverts atomically from pre-restore-backup
    await page.locator("#toast .toastUndo").click();
    await expect(page.locator(".greeting h1")).toContainText("Sai");
    await expect(page.locator(".tasks")).toContainText("Original browser task");
  });

  test("corrupt or unsupported backup is rejected cleanly with actionable error without data loss", async ({ page }) => {
    await page.goto("/");
    await page.locator('[data-do="quick"]').first().click();
    await page.locator("#capture input").fill("Keep me safe");
    await page.locator("#capture .add").click();

    await page.locator('[data-do="settings"]').first().click();
    const badBackup = JSON.stringify({
      schemaVersion: 99,
      profile: "Future",
      theme: "cream",
      budget: 0,
      days: {},
      reset: {},
      tasks: [],
      habits: [],
      books: [],
      expenses: [],
      goals: [],
    });
    await page.locator("#restore").setInputFiles({
      name: "future-bad.json",
      mimeType: "application/json",
      buffer: Buffer.from(badBackup, "utf8"),
    });

    await expect(page.locator("#toast")).toContainText("newer than this app");
    await expect(page.locator("dialog")).not.toContainText("Restore backup?");
    await page.locator("dialog [data-do='close']").first().click();
    await expect(page.locator(".tasks")).toContainText("Keep me safe");
  });

  test("malformed journal tags are sanitized cleanly and never crash Journal", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");

    const badTagsBackup = {
      ...legacyFixture,
      days: {
        "2026-12-23": {
          mood: 3,
          tags: "Calm, Focused",
          note: "Survived malformed tags",
        },
      },
    };
    await page.locator('[data-do="settings"]').first().click();
    await page.locator("#restore").setInputFiles({
      name: "bad-tags.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(badTagsBackup), "utf8"),
    });
    await expect(page.locator("dialog")).toContainText("Restore backup?");
    await page.locator("dialog .primary").click();

    await page.locator('[data-do="journal"]').first().click();
    await expect(page.locator("main")).toContainText("Survived malformed tags");
    await expect(page.locator("main")).toContainText("Calm");
    expect(errors).toEqual([]);
  });

  test("two concurrent tabs preserve edits without stale-snapshot overwrite and support scoped Undo", async ({ context }) => {
    const pageA = await context.newPage();
    const pageB = await context.newPage();
    await pageA.goto("/");
    await pageB.goto("/");

    await expect(pageA.locator(".greeting h1")).toBeVisible();
    await expect(pageB.locator(".greeting h1")).toBeVisible();

    // Tab A logs a habit check-in and adds Task A
    const firstHabit = pageA.locator(".tile[data-do='log']").first();
    await firstHabit.click();
    await pageA.locator('[data-do="quick"]').first().click();
    await pageA.locator("#capture input").fill("Task From Tab A");
    await pageA.locator("#capture .add").click();
    await expect(pageA.locator(".tasks")).toContainText("Task From Tab A");

    // Tab B adds Task B immediately (even if stale) -> must rebase cleanly, keeping Task A + habit check-in!
    await pageB.locator('[data-do="quick"]').first().click();
    await pageB.locator("#capture input").fill("Task From Tab B");
    await pageB.locator("#capture .add").click();
    await expect(pageB.locator(".tasks")).toContainText("Task From Tab B");
    await expect(pageB.locator(".tasks")).toContainText("Task From Tab A");

    // Reload Tab A and confirm all concurrent work survived
    await pageA.reload();
    await expect(pageA.locator(".tasks")).toContainText("Task From Tab A");
    await expect(pageA.locator(".tasks")).toContainText("Task From Tab B");

    // Now test scoped undo across concurrent changes:
    // Toggle first habit in Tab A (creating undo entry for habit toggle),
    // add another task in Tab B, then click Undo in Tab A:
    const habitWasLit = await pageA.locator(".tile[data-do='log']").first().evaluate((el) => el.classList.contains("on"));
    await pageA.locator(".tile[data-do='log']").first().click();

    await pageB.locator('[data-do="quick"]').first().click();
    await pageB.locator("#capture input").fill("Unrelated Tab B Entry");
    await pageB.locator("#capture .add").click();
    await expect(pageB.locator(".tasks")).toContainText("Unrelated Tab B Entry");

    // Undo in Tab A should revert ONLY the habit toggle while keeping Unrelated Tab B Entry!
    await pageA.locator("#toast .toastUndo").click();
    await pageA.waitForTimeout(250);
    await expect(pageA.locator(".tasks")).toContainText("Unrelated Tab B Entry");
    const habitAfterUndo = await pageA.locator(".tile[data-do='log']").first().evaluate((el) => el.classList.contains("on"));
    expect(habitAfterUndo).toBe(habitWasLit);
  });
});
