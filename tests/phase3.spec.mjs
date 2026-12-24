import { test, expect } from "@playwright/test";
import { createMockSupabaseServer, MOCK_ANON_KEY } from "./mock-supabase-server.mjs";

test.describe("Phase 3: Local-First Sync, Multi-Account RLS Isolation, Offline Outbox & PWA", () => {
  let mockSrv;
  let mockUrl;

  test.beforeAll(async () => {
    mockSrv = createMockSupabaseServer();
    mockUrl = await mockSrv.listen();
  });

  test.afterAll(async () => {
    await mockSrv?.close();
  });

  async function configureEndpointAndSignUp(page, email, password, mergeChoice = "merge") {
    await page.waitForFunction(() => Boolean(window.__daybloom?.sync));
    // Configure test sync backend via separate developer dialog (never exposed inside normal Account UI)
    await page.evaluate(
      async ({ url, key }) => {
        await window.__daybloom.sync.saveRuntimeConfig({ supabaseUrl: url, supabaseAnonKey: key });
      },
      { url: mockUrl, key: MOCK_ANON_KEY },
    );
    await page.locator('[data-do="settings"]').first().click();
    await expect(page.locator("dialog")).toContainText("Account");
    await expect(page.locator("#syncEmailInput")).toBeVisible();

    await page.locator("#syncEmailInput").fill(email);
    await page.locator("#syncPassInput").fill(password);

    // Handle optional local-to-account merge preview dialog if it appears
    const signupBtn = page.locator("#syncSignUpBtn");
    await signupBtn.click();

    const mergeDlg = page.locator("dialog:has(.syncMergeDialog)");
    if (await mergeDlg.isVisible({ timeout: 1200 }).catch(() => false)) {
      await mergeDlg.locator(`[data-merge-choice="${mergeChoice}"]`).click();
    }
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.sync.getSession()?.email || ""))
      .toBe(email);
    if (await page.locator("dialog[open]").isVisible()) {
      await page.locator("dialog[open] [data-do='close']").first().click();
    }
  }

  async function configureEndpointAndSignIn(page, email, password, mergeChoice = "cloud") {
    await page.waitForFunction(() => Boolean(window.__daybloom?.sync));
    await page.evaluate(
      async ({ url, key }) => {
        await window.__daybloom.sync.saveRuntimeConfig({ supabaseUrl: url, supabaseAnonKey: key });
      },
      { url: mockUrl, key: MOCK_ANON_KEY },
    );
    await page.locator('[data-do="settings"]').first().click();
    await expect(page.locator("#syncEmailInput")).toBeVisible();

    await page.locator("#syncEmailInput").fill(email);
    await page.locator("#syncPassInput").fill(password);
    await page.locator("#syncSignInBtn").click();

    const mergeDlg = page.locator("dialog:has(.syncMergeDialog)");
    if (await mergeDlg.isVisible({ timeout: 1200 }).catch(() => false)) {
      await mergeDlg.locator(`[data-merge-choice="${mergeChoice}"]`).click();
    }
    await expect
      .poll(() => page.evaluate(() => window.__daybloom.sync.getSession()?.email || ""))
      .toBe(email);
    if (await page.locator("dialog[open]").isVisible()) {
      await page.locator("dialog[open] [data-do='close']").first().click();
    }
  }

  test("anonymous offline use works with zero account/server needed and SW offline reload succeeds", async ({ page, context }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");

    // Wait for SW active registration so offline reload serves app shell reliably
    await page.evaluate(async () => {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready;
        return Boolean(reg.active);
      }
      return false;
    });

    await page.locator('[data-do="quick"]').first().click();
    await page.locator("#capture input").fill("Offline local task");
    await page.locator("#capture .add").click();
    await expect(page.locator(".tasks")).toContainText("Offline local task");

    // Go completely offline and reload -> SW serves cached shell + IndexedDB preserves data
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator(".tasks")).toContainText("Offline local task");
    await context.setOffline(false);

    expect(errors).toEqual([]);
  });

  test("explicit local merge skips untouched samples, two-device concurrent edits & additive water/delta sync cleanly", async ({ browser }) => {
    test.setTimeout(70000);
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    try {
      // Device 1: add real task while keeping sample tasks untouched
      await page1.goto("/");
      await page1.locator('[data-do="quick"]').first().click();
      await page1.locator("#capture input").fill("Real migrated task");
      await page1.locator("#capture .add").click();
      await expect(page1.locator(".tasks")).toContainText("Real migrated task");

      // Sign up Account A on Device 1 -> triggers explicit Merge modal!
      await page1.evaluate(
        async ({ url, key }) => {
          await window.__daybloom.sync.saveRuntimeConfig({ supabaseUrl: url, supabaseAnonKey: key });
        },
        { url: mockUrl, key: MOCK_ANON_KEY },
      );
      await page1.locator('[data-do="settings"]').first().click();
      await page1.locator("#syncEmailInput").fill("alice@example.com");
      await page1.locator("#syncPassInput").fill("secret123");
      await page1.locator("#syncSignUpBtn").click();

      await expect(page1.locator("dialog:has(.syncMergeDialog)")).toContainText("1 task");
      await page1.locator('[data-merge-choice="merge"]').click();
      await expect(page1.locator("dialog[open]")).toHaveCount(0);

      // Wait for initial sync to finish pushing
      await expect.poll(() => page1.evaluate(() => window.__daybloom.sync.getStatus().mode)).toBe("synced");

      // Device 2: sign into SAME Account A -> should receive real task, NOT untouched demo samples ("Morning walk")
      await page2.goto("/");
      await configureEndpointAndSignIn(page2, "alice@example.com", "secret123", "cloud");
      await expect(page2.locator(".tasks")).toContainText("Real migrated task");
      await expect(page2.locator(".tasks")).not.toContainText("Morning walk");

      // Two devices simultaneous unrelated edits:
      // Device 1 pours 1 water glass; Device 2 creates a book!
      await page1.locator(".water button.pour").click();
      await expect(page1.locator(".water")).toContainText("1 of");
      await page2.locator('[data-do="addBook"]').first().click();
      await page2.locator("#bookTitleInput").fill("Deep Work");
      await page2.locator("#bookTotalInput").fill("280");
      await page2.locator("dialog button.primary").click();
      await expect(page2.locator(".reading")).toContainText("Deep Work");

      // Push both devices first, then pull cross-converged state
      await page1.evaluate(() => window.__daybloom.sync.syncNow());
      await page2.evaluate(() => window.__daybloom.sync.syncNow());
      await expect.poll(() => page1.evaluate(() => window.__daybloom.sync.getStatus().pendingCount)).toBe(0);
      await expect.poll(() => page2.evaluate(() => window.__daybloom.sync.getStatus().pendingCount)).toBe(0);

      await page1.evaluate(() => window.__daybloom.sync.syncNow());
      await page2.evaluate(() => window.__daybloom.sync.syncNow());
      await expect(page1.locator(".reading")).toContainText("Deep Work");
      await expect(page2.locator(".water")).toContainText("1 of");

      // Device 1 goes OFFLINE, pours 1 glass + deletes "Real migrated task";
      // Simulated transient 5xx failure on first reconnect pushes back gracefully and retries!
      await ctx1.setOffline(true);
      await page1.locator(".water button.pour").click();
      await page1.locator('.tasks [data-do="editTask"]:has-text("Real migrated task")').click();
      await page1.locator('dialog [data-do="deleteTasks"]').click();
      await page1.locator("dialog button.primary").click();
      await expect
        .poll(() => page1.evaluate(() => window.__daybloom.sync.getStatus().pendingCount))
        .toBeGreaterThanOrEqual(2);

      // Inject transient 503 server faults so reconnect fails cleanly with explicit error status before retrying
      mockSrv.setFaultNextPush(5);
      await ctx1.setOffline(false);
      const failedPush = await page1.evaluate(() => window.__daybloom.sync.syncNow());
      expect(failedPush.ok).toBe(false);
      await expect
        .poll(() => page1.evaluate(() => window.__daybloom.sync.getStatus().mode))
        .toBe("error");

      // Clear server fault -> retry drains queue idempotently without double-counting water (total = 2, not 3!)
      mockSrv.setFaultNextPush(0);
      await page1.evaluate(() => window.__daybloom.sync.syncNow());
      await expect.poll(() => page1.evaluate(() => window.__daybloom.sync.getStatus().mode)).toBe("synced");
      await expect(page1.locator(".water")).toContainText("2 of");

      // Pull on Device 2 -> tombstone prevents deleted task from returning, water reaches 2!
      await page2.evaluate(() => window.__daybloom.sync.syncNow());
      await expect(page2.locator(".tasks")).not.toContainText("Real migrated task");
      await expect(page2.locator(".water")).toContainText("2 of");
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });

  test("same-field note conflict preserves prose draft, private photo uploads with RLS, and sign-out/account-switch isolates caches", async ({ browser, request }) => {
    test.setTimeout(95000);
    const ctxAlice = await browser.newContext();
    const ctxAlice2 = await browser.newContext();
    let ctxBob = null;
    const pageA1 = await ctxAlice.newPage();
    const pageA2 = await ctxAlice2.newPage();

    try {
      await pageA1.goto("/");
      await configureEndpointAndSignUp(pageA1, "alice2@example.com", "secret123", "cloud");

      await pageA2.goto("/");
      await configureEndpointAndSignIn(pageA2, "alice2@example.com", "secret123", "cloud");

      // Alice Device 1 uploads a private vision board photo & syncs
      await pageA1.locator('[data-do="vision"]').first().click();
      await pageA1.locator('[data-do="goal"]').first().click();
      await pageA1.locator('dialog input[name="title"]').fill("Private Studio");
      const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      await pageA1.locator("#goalPhotoInput").setInputFiles({
        name: "studio.png",
        mimeType: "image/png",
        buffer: Buffer.from(pngBase64, "base64"),
      });
      await pageA1.locator("dialog button.primary").click();
      await expect.poll(async () => {
        await pageA1.evaluate(() => window.__daybloom.sync.syncNow());
        return pageA1.evaluate(() => window.__daybloom.getState().goals[0]?.photoPath || "");
      }).toContain("uid_");

      const aliceGoal = await pageA1.evaluate(() => window.__daybloom.getState().goals[0]);
      const aliceUid = await pageA1.evaluate(() => window.__daybloom.sync.getSession().userId);

      // Concurrent same-field conflict test on Journal note:
      // Alice2 goes offline and writes "Device 2 morning prose" while Alice1 writes "Device 1 remote note" & syncs first
      await pageA1.locator('[data-do="today"]').first().click();
      await pageA1.locator('.moods .noteline[data-do="note"]').click();
      await pageA1.locator('dialog textarea[name="note"]').fill("Device 1 remote note");
      await pageA1.locator("dialog button.primary").click();
      await pageA1.evaluate(() => window.__daybloom.sync.syncNow());

      await ctxAlice2.setOffline(true);
      await pageA2.locator('.moods .noteline[data-do="note"]').click();
      await pageA2.locator('dialog textarea[name="note"]').fill("Device 2 draft prose");
      await pageA2.locator("dialog button.primary").click();
      await ctxAlice2.setOffline(false);

      // When Alice2 pulls before pushing (manual pull + conflict check), draft text is preserved cleanly!
      await pageA2.evaluate(() => window.__daybloom.sync.syncNow());
      const a2Note = await pageA2.evaluate(() => {
        const s = window.__daybloom.getState();
        const k = Object.keys(s.days).find((d) => s.days[d]?.note);
        return s.days[k]?.note || "";
      });
      expect(a2Note).toContain("Device 1 remote note");
      expect(a2Note).toContain("Device 2 draft prose");
      await ctxAlice2.close();

      // Bob creates a separate account on pageB
      ctxBob = await browser.newContext();
      const pageB = await ctxBob.newPage();
      await pageB.goto("/");
      await configureEndpointAndSignUp(pageB, "bob@example.com", "secret123", "cloud");
      const bobTok = await pageB.evaluate(() => window.__daybloom.sync.getSession().accessToken);

      // Cross-account RLS check: Bob MUST get 403 reading or deleting Alice's private photo or deleting Alice's rows!
      const crossPhotoGet = await request.get(`${mockUrl}/storage/v1/object/authenticated/goal-photos/${aliceGoal.photoPath}`, {
        headers: { apikey: MOCK_ANON_KEY, Authorization: `Bearer ${bobTok}` },
      });
      expect(crossPhotoGet.status()).toBe(403);

      const crossTableDel = await request.delete(`${mockUrl}/rest/v1/goals?user_id=eq.${aliceUid}`, {
        headers: { apikey: MOCK_ANON_KEY, Authorization: `Bearer ${bobTok}` },
      });
      expect(crossTableDel.status()).toBe(403);

      // Account switch / Sign-out safety on Device A1: signing out clears Alice's private cache cleanly
      await pageA1.locator('[data-do="settings"]').first().click();
      await pageA1.locator("#syncSignOutBtn").click();
      await expect(pageA1.locator(".accountSyncBox")).toContainText("Local only");
      await pageA1.locator("dialog [data-do='close']").first().click();
      await pageA1.locator('[data-do="vision"]').first().click();
      await expect(pageA1.locator("main")).not.toContainText("Private Studio");

      // Delete cloud data path on Bob clears Bob's server data & returns to clean local mode
      await pageB.locator('[data-do="settings"]').first().click();
      await pageB.locator("#syncDeleteCloudBtn").click();
      await pageB.locator("#confirmDeleteCloud").click();
      await pageB.locator('[data-do="settings"]').first().click();
      await expect(pageB.locator(".accountSyncBox")).toContainText("Local only");
    } finally {
      await ctxAlice.close().catch(() => {});
      await ctxAlice2.close().catch(() => {});
      if (ctxBob) await ctxBob.close().catch(() => {});
    }
  });
});
