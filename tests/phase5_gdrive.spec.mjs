import { test, expect } from "@playwright/test";
import { createMockGdriveServer } from "./mock-gdrive-server.mjs";
import { createMockSupabaseServer, MOCK_ANON_KEY } from "./mock-supabase-server.mjs";

const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2m0AAAAASUVORK5CYII=";

test.describe("Phase 5 POC: User-Owned Google Drive appDataFolder Sync", () => {
  let gdriveSrv;
  let gdriveUrl;
  let supaSrv;
  let supaUrl;

  test.beforeAll(async () => {
    gdriveSrv = createMockGdriveServer();
    gdriveUrl = await gdriveSrv.listen();
    supaSrv = createMockSupabaseServer();
    supaUrl = await supaSrv.listen();
  });

  test.afterAll(async () => {
    await gdriveSrv?.close();
    await supaSrv?.close();
  });

  async function configureGdrive(page, { compactThreshold = 20 } = {}) {
    await page.waitForFunction(() => Boolean(window.__daybloom?.gdriveSync));
    await page.evaluate(
      async ({ baseUrl, compactThreshold }) => {
        await window.__daybloom.gdriveSync.saveRuntimeConfig({
          googleClientId: "test-public-client.apps.googleusercontent.com",
          googleDriveApiBase: `${baseUrl}/drive/v3`,
          googleDriveUploadBase: `${baseUrl}/upload/drive/v3`,
          googleMockAuthUrl: baseUrl,
          compactThreshold,
        });
      },
      { baseUrl: gdriveUrl, compactThreshold },
    );
  }

  async function signInGdrive(page, email, mergeChoice = "merge") {
    const signInPromise = page.evaluate(async (em) => {
      return await window.__daybloom.gdriveSync.signIn({ mockEmail: em });
    }, email);

    const mergeDlg = page.locator("dialog:has(.syncMergeDialog)");
    if (await mergeDlg.isVisible({ timeout: 1200 }).catch(() => false)) {
      await mergeDlg.locator(`[data-merge-choice="${mergeChoice}"]`).click();
    }
    const res = await signInPromise;
    expect(res.ok).toBe(true);
  }

  test("single authoritative provider lock prevents split-brain between Google Drive and Supabase", async ({ page }) => {
    await page.goto("/");
    await configureGdrive(page);
    await page.evaluate(
      async ({ url, key }) => {
        await window.__daybloom.sync.saveRuntimeConfig({ supabaseUrl: url, supabaseAnonKey: key });
      },
      { url: supaUrl, key: MOCK_ANON_KEY },
    );

    // Connect Google Drive as authoritative provider
    await signInGdrive(page, "locktest@gmail.com", "cloud");

    // Attempting to sign into Supabase while Drive is active MUST be rejected
    const supaAttempt = await page.evaluate(async () => {
      return await window.__daybloom.sync.signUpWithPassword("locktest@gmail.com", "secret123", "Lock");
    });
    expect(supaAttempt.ok).toBe(false);
    expect(supaAttempt.error).toMatch(/sign out first/i);

    // After signing out of Google Drive, Supabase becomes selectable cleanly
    const outRes = await page.evaluate(() => window.__daybloom.gdriveSync.signOut({ discardPending: true }));
    expect(outRes.ok).toBe(true);
    const supaAfter = await page.evaluate(async () => {
      return await window.__daybloom.sync.signUpWithPassword("locktest@gmail.com", "secret123", "Lock");
    });
    expect(supaAfter.ok).toBe(true);

    // And while Supabase is active, Google Drive sign-in is blocked until signed out
    const gdriveAttempt = await page.evaluate(async () => {
      return await window.__daybloom.gdriveSync.signIn({ mockEmail: "locktest@gmail.com" });
    });
    expect(gdriveAttempt.ok).toBe(false);
    expect(gdriveAttempt.error).toMatch(/sign out first/i);
  });

  test("two-device concurrent offline edits converge via compressed op logs, resolve conflicts, and enforce tombstones", async ({ browser }) => {
    const email = "dualdevice@gmail.com";
    const TEST_DAY = "2026-12-25";
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const dev1 = await ctx1.newPage();
    const dev2 = await ctx2.newPage();

    await dev1.goto("/");
    await configureGdrive(dev1);
    await signInGdrive(dev1, email, "cloud");

    // Device 1 creates initial task & journal entry and syncs
    await dev1.locator('[data-do="quick"]').first().click();
    await dev1.locator("#capture input").fill("Shared errand to delete");
    await dev1.locator("#capture .add").click();
    await dev1.evaluate(async (k) => {
      await window.__daybloom.store.mutate("Init journal", (d) => {
        d.days[k] = { ...(d.days[k] || {}), note: "Morning baseline note" };
      });
      await window.__daybloom.gdriveSync.syncNow();
    }, TEST_DAY);

    // Verify compressed gzipped op log landed inside appDataFolder
    const filesAfter1 = gdriveSrv.getUserFiles(email);
    expect(filesAfter1.some((f) => /^ops-v\d+-.*\.json\.gz$/.test(f.name))).toBe(true);
    const gzFile = filesAfter1.find((f) => f.name.endsWith(".json.gz"));
    // Check gzip magic header 0x1f 0x8b
    expect(gzFile.bytes[0]).toBe(0x1f);
    expect(gzFile.bytes[1]).toBe(0x8b);

    // Device 2 signs into same Google account and pulls Device 1's work
    await dev2.goto("/");
    await configureGdrive(dev2);
    await signInGdrive(dev2, email, "cloud");
    await expect(dev2.locator("main")).toContainText("Shared errand to delete");

    // Both devices go offline and make simultaneous edits:
    // Device 1: pours 2 glasses of water, deletes "Shared errand to delete", edits journal note to "Device 1 text"
    // Device 2: pours 3 glasses of water, adds a book "Dune", edits same journal note to "Device 2 draft"
    await ctx1.setOffline(true);
    await ctx2.setOffline(true);

    await dev1.evaluate(async (k) => {
      await window.__daybloom.store.mutate(
        "Dev1 concurrent edits",
        (d) => {
          d.days[k] = { ...(d.days[k] || {}), water: (d.days[k]?.water || 0) + 2, note: "Device 1 text" };
          d.tasks = d.tasks.filter((t) => t.title !== "Shared errand to delete");
        },
        { waterDeltaDay: k },
      );
    }, TEST_DAY);

    await dev2.evaluate(async (k) => {
      await window.__daybloom.store.mutate(
        "Dev2 concurrent edits",
        (d) => {
          d.days[k] = { ...(d.days[k] || {}), water: (d.days[k]?.water || 0) + 3, note: "Device 2 draft" };
          d.books.push({ id: "bk_dune", title: "Dune", author: "Frank Herbert", total: 600, current: 42, rating: 5 });
        },
        { waterDeltaDay: k },
      );
    }, TEST_DAY);

    // Reconnect Device 1 first, then Device 2, then Device 1 pulls Device 2
    await ctx1.setOffline(false);
    await dev1.evaluate(() => window.__daybloom.gdriveSync.syncNow());

    await ctx2.setOffline(false);
    await dev2.evaluate(() => window.__daybloom.gdriveSync.syncNow());

    await dev1.evaluate(() => window.__daybloom.gdriveSync.syncNow());

    const st1 = await dev1.evaluate(() => window.__daybloom.getState());
    const st2 = await dev2.evaluate(() => window.__daybloom.getState());

    // Book from Dev 2 converged to Dev 1
    expect(st1.books.some((b) => b.title === "Dune")).toBe(true);
    expect(st2.books.some((b) => b.title === "Dune")).toBe(true);

    // Tombstone from Dev 1 prevented resurrection on Dev 2
    expect(st1.tasks.some((t) => t.title === "Shared errand to delete")).toBe(false);
    expect(st2.tasks.some((t) => t.title === "Shared errand to delete")).toBe(false);

    // Additive water deltas combined without clobbering (2 + 3 = 5)
    expect(st1.days[TEST_DAY].water).toBe(5);
    expect(st2.days[TEST_DAY].water).toBe(5);

    // Same-field journal prose conflict preserved Dev 2's local draft cleanly instead of silent overwrite
    expect(st2.days[TEST_DAY].note).toContain("Device 2 draft");

    await ctx1.close();
    await ctx2.close();
  });

  test("safe compaction uploads snapshot BEFORE deleting op logs, separates vision photos, and recovers snapshots", async ({ browser }) => {
    const email = "compact@gmail.com";
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const dev1 = await ctx1.newPage();
    const dev2 = await ctx2.newPage();

    await dev1.goto("/");
    await configureGdrive(dev1, { compactThreshold: 3 });
    await signInGdrive(dev1, email, "cloud");

    // 3 sync passes trigger automatic safe compaction at threshold = 3
    for (let i = 1; i <= 3; i++) {
      await dev1.evaluate(async (idx) => {
        await window.__daybloom.store.mutate(`Task ${idx}`, (d) => {
          d.tasks.push({ id: `t_c_${idx}`, title: `Compacted task ${idx}`, day: "2026-12-25", done: false });
        });
        await window.__daybloom.gdriveSync.syncNow();
      }, i);
    }

    // Verify snapshot was uploaded strictly BEFORE any op file was deleted
    const events = gdriveSrv.getUserEvents(email);
    const snapUploadIdx = events.findIndex((e) => e.type === "upload" && e.name.startsWith("snapshot-v"));
    const firstDeleteIdx = events.findIndex((e) => e.type === "delete" && e.name.startsWith("ops-v"));
    expect(snapUploadIdx).toBeGreaterThan(-1);
    expect(firstDeleteIdx).toBeGreaterThan(snapUploadIdx);

    // Verify compressed snapshot exists & old op logs were pruned
    const filesNow = gdriveSrv.getUserFiles(email);
    expect(filesNow.filter((f) => f.name.startsWith("snapshot-v")).length).toBe(1);
    expect(filesNow.filter((f) => f.name.startsWith("ops-v")).length).toBe(0);

    // Add a goal with a vision photo -> stored as separate Drive file, NOT embedded in snapshot JSON
    await dev1.evaluate(async (pngUrl) => {
      const pid = "ph_vision_1";
      await window.__daybloom.store.savePhoto(pid, pngUrl);
      await window.__daybloom.store.mutate("Add vision photo goal", (d) => {
        d.goals.push({ id: "g_vis_1", title: "Kyoto Garden", photoId: pid, photo: "", milestones: [] });
      });
      await window.__daybloom.gdriveSync.syncNow();
    }, TINY_PNG_DATA_URL);

    const filesWithPhoto = gdriveSrv.getUserFiles(email);
    expect(filesWithPhoto.some((f) => f.name === "photo-ph_vision_1.png")).toBe(true);

    // Device 2 joins fresh -> hydrates from snapshot + downloads separate photo lazily
    await dev2.goto("/");
    await configureGdrive(dev2, { compactThreshold: 3 });
    await signInGdrive(dev2, email, "cloud");

    const dev2Check = await dev2.evaluate(async () => {
      const st = window.__daybloom.getState();
      const ph = await window.__daybloom.store.getPhotoRecord("ph_vision_1");
      return {
        tasks: st.tasks.map((t) => t.title),
        hasGoal: st.goals.some((g) => g.title === "Kyoto Garden"),
        hasPhotoData: Boolean(ph?.dataUrl?.startsWith("data:image/png")),
      };
    });
    expect(dev2Check.tasks).toContain("Compacted task 1");
    expect(dev2Check.tasks).toContain("Compacted task 3");
    expect(dev2Check.hasGoal).toBe(true);
    expect(dev2Check.hasPhotoData).toBe(true);

    // Create a second snapshot after deleting a task, then recover Snapshot 1 via Manage Google Drive data UI
    const snapBeforeId = filesNow.find((f) => f.name.startsWith("snapshot-v")).id;
    await dev1.evaluate(async () => {
      await window.__daybloom.store.mutate("Remove task 1", (d) => {
        d.tasks = d.tasks.filter((t) => t.title !== "Compacted task 1");
      });
      await window.__daybloom.gdriveSync.compactNow();
    });

    await dev1.locator('[data-do="settings"]').first().click();
    await expect(dev1.locator(".accountSyncBox")).toContainText("Google Drive");
    await dev1.locator("#syncDeleteCloudBtn").click();
    await expect(dev1.locator("dialog")).toContainText("Manage Google Drive data");
    await expect(dev1.locator(`[data-recover-snap="${snapBeforeId}"]`)).toBeVisible();
    await dev1.locator(`[data-recover-snap="${snapBeforeId}"]`).click();

    await expect
      .poll(() =>
        dev1.evaluate(() => window.__daybloom.getState().tasks.some((t) => t.title === "Compacted task 1")),
      )
      .toBe(true);

    await ctx1.close();
    await ctx2.close();
  });

  test("expired OAuth token (401) and storage exhaustion (403) never block local edits and recover cleanly", async ({ page }) => {
    const email = "resilient@gmail.com";
    await page.goto("/");
    await configureGdrive(page);
    await signInGdrive(page, email, "cloud");

    // 1. Simulate expired 1-hour access token on server
    gdriveSrv.expireUserTokens(email);
    await page.locator('[data-do="quick"]').first().click();
    await page.locator("#capture input").fill("Saved while token expired");
    await page.locator("#capture .add").click();

    const expRes = await page.evaluate(() => window.__daybloom.gdriveSync.syncNow());
    expect(expRes.ok).toBe(false);
    expect(expRes.authExpired).toBe(true);

    // Local planner stays 100% accessible and pending edit stays queued
    await expect(page.locator("main")).toContainText("Saved while token expired");
    const statusExpired = await page.evaluate(() => window.__daybloom.gdriveSync.getStatus());
    expect(statusExpired.mode).toBe("auth_expired");
    expect(statusExpired.pendingCount).toBeGreaterThan(0);

    // Settings shows clean Reconnect Google Drive button
    await page.locator('[data-do="settings"]').first().click();
    await expect(page.locator("#gdriveReconnectBtn")).toBeVisible();
    await page.locator("#gdriveReconnectBtn").click();
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.gdriveSync.getStatus().mode))
      .toBe("synced");

    // 2. Simulate Google Drive storage quota exhaustion (403 storageQuotaExceeded)
    gdriveSrv.setQuotaExceeded(email, true);
    await page.evaluate(async () => {
      await window.__daybloom.store.mutate("Task while drive full", (d) => {
        d.tasks.push({ id: "t_full_1", title: "Saved while Drive full", day: "2026-12-25", done: false });
      });
    });
    const fullRes = await page.evaluate(() => window.__daybloom.gdriveSync.syncNow());
    expect(fullRes.ok).toBe(false);
    expect(fullRes.quotaExceeded).toBe(true);
    const statusFull = await page.evaluate(() => window.__daybloom.gdriveSync.getStatus());
    expect(statusFull.mode).toBe("quota_exceeded");
    expect(statusFull.pendingCount).toBeGreaterThan(0);

    // Clear quota exhaustion -> Sync now drains queued edit cleanly
    gdriveSrv.setQuotaExceeded(email, false);
    const recovered = await page.evaluate(() => window.__daybloom.gdriveSync.syncNow());
    expect(recovered.ok).toBe(true);
    const statusAfter = await page.evaluate(() => window.__daybloom.gdriveSync.getStatus());
    expect(statusAfter.mode).toBe("synced");
    expect(statusAfter.pendingCount).toBe(0);
  });

  test("cross-user appDataFolder isolation ensures User B never sees User A files", async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await pageA.goto("/");
    await configureGdrive(pageA);
    await signInGdrive(pageA, "alice@gmail.com", "cloud");
    await pageA.evaluate(async () => {
      await window.__daybloom.store.mutate("Alice private task", (d) => {
        d.tasks.push({ id: "t_alice_secret", title: "Alice top secret entry", day: "2026-12-25", done: false });
      });
      await window.__daybloom.gdriveSync.syncNow();
    });

    await pageB.goto("/");
    await configureGdrive(pageB);
    await signInGdrive(pageB, "bob@gmail.com", "cloud");
    const bobState = await pageB.evaluate(() => window.__daybloom.getState());
    expect(bobState.tasks.some((t) => t.title === "Alice top secret entry")).toBe(false);

    await ctxA.close();
    await ctxB.close();
  });
});
