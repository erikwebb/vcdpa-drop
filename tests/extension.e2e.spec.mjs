import { chromium, expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT_DIR = path.join(ROOT, "extension");

test.describe("Virginia VCDPA Deletion & Opt-Out Companion MV3 Extension E2E", () => {
  test("auto-syncs site -> extension -> live write-back -> reset propagation", async () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vcdpa-ext-"));
    const bravePath = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
    const launchOpts = process.env.CI || !fs.existsSync(bravePath)
      ? { channel: "chromium", headless: true }
      : { executablePath: bravePath, headless: true };
    const context = await chromium.launchPersistentContext(userDataDir, {
      ...launchOpts,
      args: [
        "--headless=new",
        `--disable-extensions-except=${EXT_DIR}`,
        `--load-extension=${EXT_DIR}`,
      ],
    });

    try {
      let [sw] = context.serviceWorkers();
      if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 10_000 });
      const extId = sw.url().split("/")[2];
      expect(extId).toMatch(/^[a-p]{32}$/);

      // 1. Open vcdpa-drop, skip tour, load demo brokers + identity + confirmed triage
      const appPage = await context.newPage();
      await appPage.goto("http://127.0.0.1:4173/");
      await appPage.evaluate(() => localStorage.clear());
      await appPage.reload();
      await appPage.click("#tour-skip-btn");

      await appPage.click("#hero-load-demo-btn");
      await appPage.fill("#profile-name", "Jordan Taylor");
      await appPage.fill("#profile-email", "jordan@example.net");
      await appPage.fill("#profile-city", "Richmond");

      await appPage.selectOption("#broker-select", "demo-bg-example");
      await appPage.click('#triage-status-group button[data-triage="confirmed"]');
      await appPage.click('#exposed-field-tags button[data-field="phone"]');
      await appPage.locator('details.accordion:has(#profile-phone) > summary').click();
      await appPage.fill("#profile-phone", "804-555-0148");

      // 2. Open extension Side Panel and verify automatic sync
      const panelPage = await context.newPage();
      await panelPage.goto(`chrome-extension://${extId}/sidepanel.html`);
      await expect(panelPage.locator("#sync-status")).toContainText("Auto-synced • 6 brokers");
      await expect(panelPage.locator("#fcount-confirmed")).toHaveText("(1)");
      await expect(panelPage.locator("#broker-select")).toHaveValue("demo-bg-example");
      await expect(panelPage.locator("#chips")).toContainText("804-555-0148");
      await expect(panelPage.locator("#request-body-preview")).toContainText("Demo Background Checks");

      // 3. Log submission in Side Panel -> updates Side Panel status AND open vcdpa-drop tab live
      await panelPage.fill("#ref-input", "EXT-LIVE-42");
      await panelPage.click("#mark-sent-btn");
      await expect(panelPage.locator("#request-status-banner")).toBeVisible();
      await expect(panelPage.locator("#req-status-pill")).toHaveText("sent");
      await expect(panelPage.locator("#req-status-meta")).toContainText("Ref: EXT-LIVE-42");
      await expect(panelPage.locator("#status-transition-row")).toBeVisible();

      await expect(appPage.locator("#tracker-count-badge")).toHaveText("1");
      await expect(appPage.locator("#selected-broker-card .broker-tracker-status")).toContainText("Ref: EXT-LIVE-42");

      // 4. Status transition from Side Panel syncs back live
      await panelPage.selectOption("#status-transition-select", "fulfilled");
      await panelPage.click("#update-status-btn");
      await expect(panelPage.locator("#req-status-pill")).toHaveText("fulfilled");
      await expect(appPage.locator("#selected-broker-card .broker-tracker-status")).toContainText("fulfilled");

      // 4b. Overdue / 90-day re-check requests surface Needs Attention chip & toolbar badge
      await appPage.evaluate(() => {
        const oldDate = new Date(Date.now() - 95 * 86400000).toISOString().slice(0, 10);
        const pastDue = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
        const reqs = JSON.parse(localStorage.getItem("vcdpa_drop_requests_v1") || "[]");
        if (reqs[0]) {
          reqs[0].events = [{ timestamp: `${oldDate}T12:00:00Z`, event_type: "status_change", from_status: "sent", to_status: "fulfilled", note: "Old resolution" }];
        }
        const brokers = JSON.parse(localStorage.getItem("vcdpa_drop_brokers_v1") || "[]");
        const secondBroker = brokers.find((b) => b.slug !== "demo-bg-example");
        reqs.push({
          id: 99,
          broker_slug: secondBroker.slug,
          broker_name: secondBroker.name,
          status: "sent",
          due_date: pastDue,
          sent_at: `${oldDate}T12:00:00Z`,
          events: [],
        });
        localStorage.setItem("vcdpa_drop_requests_v1", JSON.stringify(reqs));
        window.dispatchEvent(new Event("storage"));
      });
      await expect(panelPage.locator("#attention-banner")).toBeVisible();
      await expect(panelPage.locator("#attention-title")).toHaveText("2 brokers need attention");
      await expect(panelPage.locator("#attention-detail")).toContainText("1 due/overdue");
      await expect(panelPage.locator("#attention-detail")).toContainText("1 90-day re-check");
      await expect(panelPage.locator('#ext-filter-chips .fchip[data-filter="attention"]')).toBeVisible();
      await expect(panelPage.locator("#fcount-attention")).toHaveText("(2)");
      await panelPage.click("#attention-review-btn");
      await expect(panelPage.locator("#broker-select option")).toHaveCount(2);
      const badgeText = await sw.evaluate(() => chrome.action.getBadgeText({}));
      expect(badgeText).toBe("2");

      // 5. Reset App in vcdpa-drop clears extension storage automatically
      await appPage.click("#topbar-reset-app-btn");
      await appPage.click("#reset-select-all-btn");
      await appPage.click("#reset-confirm-btn");
      await expect(panelPage.locator("#empty-state")).toBeVisible();
      await expect(panelPage.locator("#open-webapp-btn")).toBeVisible();
      await expect(panelPage.locator("#open-webapp-btn")).toHaveAttribute("href", "https://www.erikwebb.net/vcdpa-drop/");
    } finally {
      await context.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
