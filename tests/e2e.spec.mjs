import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = path.join(ROOT, "fixtures");

test.describe("vcdpa-drop E2E", () => {
  /** @type {string[]} */
  let consoleErrors = [];
  /** @type {string[]} */
  let pageErrors = [];
  /** @type {string[]} */
  let externalRequests = [];

  test.beforeEach(async ({ page }) => {
    consoleErrors = [];
    pageErrors = [];
    externalRequests = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("request", (req) => {
      const url = req.url();
      if (!url.startsWith("http://127.0.0.1:4173") && !url.startsWith("data:") && !url.startsWith("blob:")) {
        externalRequests.push(url);
      }
    });

    await page.goto("/");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
  });

  test.afterEach(() => {
    expect(pageErrors, "Unexpected uncaught page errors").toEqual([]);
    expect(consoleErrors, "Unexpected console errors").toEqual([]);
    expect(externalRequests, "Strict CSP must block/avoid outbound requests").toEqual([]);
  });

  test("first-run onboarding hero, empty defaults, and 4-step tour", async ({ page }) => {
    // Onboarding hero front and center; workspace hidden
    await expect(page.locator("#empty-import-hero")).toBeVisible();
    await expect(page.locator("#generator-workspace")).toBeHidden();

    // Auto-launched 4-step onboarding tour
    await expect(page.locator("#tour-layer")).toBeVisible();
    await expect(page.locator("#tour-step-counter")).toHaveText("Step 1 of 4");

    await page.click("#tour-next-btn");
    await expect(page.locator("#tour-step-counter")).toHaveText("Step 2 of 4");
    await expect(page.locator("#tour-spotlight")).toBeVisible();

    await page.click("#tour-next-btn");
    await expect(page.locator("#tour-step-counter")).toHaveText("Step 3 of 4");

    await page.click("#tour-next-btn");
    await expect(page.locator("#tour-step-counter")).toHaveText("Step 4 of 4");
    await expect(page.locator("#view-tracker")).toBeVisible();

    await page.click("#tour-next-btn");
    await expect(page.locator("#tour-layer")).toBeHidden();
    await expect(page.locator("#empty-import-hero")).toBeVisible();

    // Verified header subtitle tooltip link and HB 638 banner
    await expect(page.locator('.brand-sub a[href="https://privacy.ca.gov/drop/"]')).toHaveCount(1);
    await expect(page.locator("#hb638-banner")).toBeVisible();
    await page.click("#dismiss-hb638-banner-btn");
    await expect(page.locator("#hb638-banner")).toBeHidden();

    // Verify Preview LLM Prompt popover
    await expect(page.locator("#llm-prompt-modal")).toBeHidden();
    await page.click("#hero-copy-prompt-btn");
    await expect(page.locator("#llm-prompt-modal")).toBeVisible();
    const promptContent = await page.locator("#llm-prompt-textarea").inputValue();
    expect(promptContent).toContain("Convert the redacted data broker exposure report");
    await page.click("#llm-prompt-modal-close-btn");
    await expect(page.locator("#llm-prompt-modal")).toBeHidden();
  });

  test("additive imports, triage, parent collapse, alias modes, export toggle, and workspace tour", async ({ page }) => {
    // Dismiss auto tour first
    await expect(page.locator("#tour-layer")).toBeVisible();
    await page.click("#tour-skip-btn");

    // 1. Paste markdown-fenced LLM JSON exposure report
    const fencedJson = [
      "```json",
      JSON.stringify([
        {
          name: "Example Data Corp",
          website: "https://example-data.example",
          exposure_status: "confirmed",
          discovery_source: "optery_free_scan",
          exposed_fields: ["street_address", "phone"],
          evidence_note: "Current address shown in preview",
        },
        {
          name: "Wrong Person Match",
          website: "https://wrong-match.example",
          exposure_status: "false_positive",
        },
      ]),
      "```",
    ].join("\n");

    await page.fill("#hero-paste-textarea", fencedJson);
    await page.click("#hero-import-btn");

    await expect(page.locator("#empty-import-hero")).toBeHidden();
    await expect(page.locator("#generator-workspace")).toBeVisible();
    await expect(page.locator("#broker-total-count")).toHaveText("(2)");

    // Snackbar sizing check (M3-style larger readability)
    const toastBox = await page.locator("#toast").boundingBox();
    expect(toastBox?.height ?? 0).toBeGreaterThanOrEqual(48);
    await page.click("#toast-close-btn");
    await expect(page.locator("#toast")).toBeHidden();

    // 2. Additive file import of CA CPPA CSV + Optery + markramm
    await page.locator("#import-details summary").click();
    await expect(page.locator("#import-details")).toHaveAttribute("open", "");

    await page.setInputFiles("#registry-file-input", path.join(FIXTURES, "sample_ca_cppa.csv"));
    // Accordion must stay open on subsequent imports so summary is visible
    await expect(page.locator("#import-details")).toHaveAttribute("open", "");
    await expect(page.locator("#import-status-box")).toContainText("+3 new");
    await expect(page.locator("#import-status-box")).toContainText("1 merged");
    await expect(page.locator("#broker-total-count")).toHaveText("(5)");

    await page.setInputFiles("#registry-file-input", path.join(FIXTURES, "sample_optery.json"));
    await expect(page.locator("#broker-total-count")).toHaveText("(6)");

    await page.setInputFiles("#registry-file-input", path.join(FIXTURES, "sample_markramm.json"));
    await expect(page.locator("#import-status-box")).toContainText("1 merged");

    // 3. Identity fields start completely empty (no dummy defaults)
    await expect(page.locator("#profile-name")).toHaveValue("");
    await expect(page.locator("#profile-email")).toHaveValue("");
    await expect(page.locator("#profile-city")).toHaveValue("");
    await expect(page.locator("#profile-state")).toHaveValue("VA");
    await expect(page.locator("#live-preview-output")).toContainText("[Your Full Name]");

    // Validation requires user to fill out name, email, and city before dispatch or copy
    await page.click("#copy-btn");
    await expect(page.locator("#toast")).toBeVisible();
    await expect(page.locator("#toast-message")).toContainText("Please enter your Full Name in Step 2.");
    await page.click("#toast-close-btn");

    // 4. Filter chips & exposure triage
    await page.click('#intake-chips .chip[data-filter="confirmed"]');
    await expect(page.locator("#broker-select option")).toHaveCount(1);
    await expect(page.locator("#selected-broker-card")).toContainText("Example Data Corp");
    await expect(page.locator("#selected-broker-card")).toContainText("ca_cppa");
    await expect(page.locator("#selected-broker-card")).toContainText("optery");

    // 5. Fill identity + test mutually-exclusive Sender Email Strategy + Masked +alias
    await page.fill("#profile-name", "Pat Tester");
    await page.fill("#profile-email", "pat@example.net");
    await page.fill("#profile-city", "Richmond");

    await expect(page.locator("#sender-preview-text")).toContainText("pat+vcdpa-drop-example-data-example@example.net");
    await expect(page.locator("#alias-domain-field")).toBeHidden();
    await expect(page.locator("#alias-override-field")).toBeHidden();

    await page.click('#alias-mode-group [data-alias-mode="domain"]');
    await expect(page.locator("#alias-domain-field")).toBeVisible();
    await expect(page.locator("#alias-override-field")).toBeHidden();
    await page.fill("#alias-domain", "privacy.example.org");
    await expect(page.locator("#sender-preview-text")).toContainText("@privacy.example.org");

    await page.click('#alias-mode-group [data-alias-mode="override"]');
    await expect(page.locator("#alias-override-field")).toBeVisible();
    await expect(page.locator("#alias-domain-field")).toBeHidden();
    await page.fill("#alias-override", "bucket@fastmail.fm");
    await expect(page.locator("#sender-preview-text")).toHaveText("bucket@fastmail.fm");
    await page.check("#override-plus-alias");
    await expect(page.locator("#sender-preview-text")).toContainText("bucket+vcdpa-drop-example-data-example@fastmail.fm");

    await page.click('#alias-mode-group [data-alias-mode="primary"]');
    await expect(page.locator("#disclosure-warnings")).toContainText("primary email address");
    await page.click('#alias-mode-group [data-alias-mode="override"]');

    // 6. Two-tier Export Format + VA AG link + Mail Merge callout toggle
    await expect(page.locator("#ag-subformat-row")).toBeHidden();
    await expect(page.locator("#mailmerge-callout")).toBeVisible();
    await expect(page.locator("#va-ag-link-btn")).toBeHidden();

    await page.click('#notice-mode-group [data-mode="ag_packet"]');
    await expect(page.locator("#ag-subformat-row")).toBeVisible();
    await expect(page.locator("#mailmerge-callout")).toBeHidden();
    await expect(page.locator("#va-ag-link-btn")).toBeVisible();

    await page.locator('label.format-opt:has(input[value="json"])').click();
    const jsonPreview = await page.locator("#live-preview-output").textContent();
    const parsedPacket = JSON.parse(jsonPreview || "{}");
    expect(parsedPacket.statute).toBe("Va. Code § 59.1-575 et seq.");
    expect(parsedPacket.exposure?.status).toBe("confirmed");
    expect(parsedPacket.exposure?.exposed_fields).toEqual(["street_address", "phone"]);

    // 7. Full 11-step workspace walkthrough tour
    await page.click("#start-tour-btn");
    await expect(page.locator("#tour-step-counter")).toHaveText("Step 1 of 11");
    for (let step = 2; step <= 11; step += 1) {
      await page.click("#tour-next-btn");
      await expect(page.locator("#tour-step-counter")).toHaveText(`Step ${step} of 11`);
    }
    await expect(page.locator("#view-tracker")).toBeVisible();
    await page.click("#tour-next-btn");
    await expect(page.locator("#tour-layer")).toBeHidden();
    await expect(page.locator("#view-generator")).toBeVisible();
  });

  test("batch queue, row-click bulk select, status transition, anonymized stats, HB 638 modal, and selective reset", async ({ page }) => {
    await expect(page.locator("#tour-layer")).toBeVisible();
    await page.click("#tour-skip-btn");

    // Load 6 synthetic demo brokers (includes parent/child cluster)
    await page.click("#hero-load-demo-btn");
    await expect(page.locator("#broker-total-count")).toHaveText("(6)");

    // Test white-label child -> parent jump
    await page.selectOption("#broker-select", "acme-lookup-example");
    await expect(page.locator("#selected-broker-card")).toContainText("White-label / child brand");
    await page.click('#selected-broker-card button:has-text("Jump to Parent")');
    await expect(page.locator("#broker-select")).toHaveValue("acme-people-example");

    // Fill identity
    await page.fill("#profile-name", "Pat Tester");
    await page.fill("#profile-email", "pat@example.net");
    await page.fill("#profile-city", "Richmond");

    // Batch queue all visible brokers
    await page.locator("#batch-details summary").click();
    await page.check("#batch-select-all");
    await page.click("#batch-save-btn");

    await expect(page.locator("#view-tracker")).toBeVisible();
    await expect(page.locator("#tracker-tbody tr")).toHaveCount(6);

    // Click directly on the first row (not checkbox/button) to select it
    const firstRow = page.locator("#tracker-tbody tr").first();
    await firstRow.locator("td").nth(2).click();
    await expect(firstRow).toHaveClass(/row-selected/);
    await expect(page.locator("#tracker-bulk-bar")).toBeVisible();
    await expect(page.locator("#tracker-selected-count")).toHaveText("1 selected");

    // Bulk mark as sent -> starts 45-day clock
    await page.selectOption("#tracker-bulk-status-select", "sent");
    await page.click("#tracker-bulk-apply-btn");
    await expect(firstRow).toContainText("sent");
    await expect(firstRow).toContainText("45d left");

    // Anonymized community stats card contains zero PII
    await page.locator("#community-stats-card details summary").click();
    const statsText = (await page.locator("#community-stats-preview").textContent()) || "";
    expect(statsText).toContain("Total Tracked Requests:** 6");
    expect(statsText).toContain("sent: 1");
    expect(statsText).not.toContain("Pat Tester");
    expect(statsText).not.toContain("pat@example.net");
    expect(statsText).not.toContain("Richmond");

    // HB 638 email composer modal
    await page.click("#open-hb638-email-btn");
    await expect(page.locator("#hb638-modal")).toBeVisible();
    await page.fill("#hb638-to", "del.example@house.virginia.gov");
    const mailtoHref = (await page.locator("#hb638-mailto-btn").getAttribute("href")) || "";
    expect(mailtoHref).toContain("del.example%40house.virginia.gov");
    expect(mailtoHref).toContain(encodeURIComponent("https://privacy.ca.gov/drop/"));
    await page.click("#hb638-modal-close-btn");
    await expect(page.locator("#hb638-modal")).toBeHidden();

    // Selective reset: clear ONLY profile, keep brokers & requests
    await page.click("#topbar-reset-app-btn");
    await expect(page.locator("#reset-modal")).toBeVisible();
    await page.uncheck("#reset-opt-brokers");
    await page.uncheck("#reset-opt-exposures");
    await page.check("#reset-opt-profile");
    await page.click("#reset-confirm-btn");

    await expect(page.locator("#tracker-count-badge")).toHaveText("6");
    await page.click('.mode-tab[data-view="generator"]');
    await expect(page.locator("#generator-workspace")).toBeVisible();
    await expect(page.locator("#profile-name")).toHaveValue("");

    // Full reset returns to onboarding import hero
    await page.click("#topbar-reset-app-btn");
    await page.click("#reset-select-all-btn");
    await page.click("#reset-confirm-btn");
    await expect(page.locator("#empty-import-hero")).toBeVisible();
    await expect(page.locator("#tracker-count-badge")).toHaveText("0");
  });

  test("bulk editing, status transitions, invalid-transition skips, and Mail Merge CSV export", async ({ page }) => {
    await expect(page.locator("#tour-layer")).toBeVisible();
    await page.click("#tour-skip-btn");

    // Load 6 synthetic demo brokers (3 email-capable, 2 portal-only, 1 manual)
    await page.click("#hero-load-demo-btn");
    await page.fill("#profile-name", "Taylor Virginia");
    await page.fill("#profile-email", "taylor@example.net");
    await page.fill("#profile-city", "Arlington");

    // Queue all 6 demo brokers into Tracked Requests
    await page.locator("#batch-details summary").click();
    await page.check("#batch-select-all");
    await page.click("#batch-save-btn");

    await expect(page.locator("#view-tracker")).toBeVisible();
    const rows = page.locator("#tracker-tbody tr");
    await expect(rows).toHaveCount(6);

    // Selecting 2 rows sets Select All checkbox to indeterminate state
    const emailRow1 = rows.filter({ hasText: "Acme People Search LLC" });
    const emailRow2 = rows.filter({ hasText: "Example Data Corp" });
    const portalRow = rows.filter({ hasText: "Demo Background Checks" });

    await emailRow1.locator("td").nth(2).click();
    await portalRow.locator("td").nth(2).click();
    await expect(page.locator("#tracker-selected-count")).toHaveText("2 selected");
    const isIndeterminate = await page.locator("#tracker-select-all").evaluate((el) => el.indeterminate);
    expect(isIndeterminate).toBe(true);

    // Mail Merge Selected exports ONLY email-capable selected rows (skips portal-only row)
    const [selectedDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#tracker-bulk-mailmerge-btn"),
    ]);
    expect(selectedDownload.suggestedFilename()).toMatch(/^vcdpa-drop-mail-merge-\d{4}-\d{2}-\d{2}\.csv$/);
    const selectedCsvPath = await selectedDownload.path();
    const selectedCsv = fs.readFileSync(selectedCsvPath, "utf8");
    const csvHeader = selectedCsv.split(/\r?\n/)[0];
    expect(csvHeader).toBe("request_id,broker_name,status,to_email,from_email,subject,body,sent_date,due_date,opt_out_url");
    expect(selectedCsv).toContain("privacy@acme-people.example");
    expect(selectedCsv).not.toContain("Demo Background Checks");
    expect(selectedCsv).not.toContain("privacy@example-data.example");
    await expect(page.locator("#toast")).toContainText("Exported 1 request(s) to Mail Merge CSV.");

    // Clear selection hides bulk bar
    await page.click("#tracker-clear-selection-btn");
    await expect(page.locator("#tracker-bulk-bar")).toBeHidden();

    // Select all -> bulk transition all 6 drafts to sent (starts 45-day clocks)
    await page.check("#tracker-select-all");
    await expect(page.locator("#tracker-selected-count")).toHaveText("6 selected");
    await page.selectOption("#tracker-bulk-status-select", "sent");
    await page.click("#tracker-bulk-apply-btn");
    await expect(page.locator("#toast")).toContainText("Updated 6 request(s) to sent.");
    await expect(emailRow1).toContainText("45d left");
    await expect(emailRow2).toContainText("45d left");

    // Individually transition Example Data Corp -> fulfilled (terminal) with custom note via Manage modal
    await emailRow2.locator('button:has-text("Manage")').click();
    await expect(page.locator("#request-modal")).toBeVisible();
    await page.locator("#request-modal form select").selectOption("fulfilled");
    await page.locator("#request-modal form input").fill("Broker confirmed deletion #DEL-42");
    await page.click('#request-modal form button[type="submit"]');
    await expect(page.locator("#request-modal")).toContainText("Broker confirmed deletion #DEL-42");
    await expect(page.locator("#request-modal")).toContainText("sent → fulfilled");
    await page.click("#modal-close-btn");

    // Re-apply Select All -> bulk transition to extended_45d: skips terminal fulfilled row!
    await page.selectOption("#tracker-bulk-status-select", "extended_45d");
    await page.click("#tracker-bulk-apply-btn");
    await expect(page.locator("#toast")).toContainText("Updated 5 request(s) to extended 45d (1 skipped — invalid transition).");
    await expect(emailRow1).toContainText("extended 45d");
    await expect(emailRow1).toContainText("90d left");
    await expect(emailRow2).toContainText("fulfilled");

    // Applying a second +45d extension is rejected by VCDPA state machine
    await page.click("#tracker-bulk-apply-btn");
    await expect(page.locator("#toast")).toContainText("Updated 0 request(s) to extended 45d (6 skipped — invalid transition).");
    await expect(page.locator("#toast")).toHaveClass(/error/);

    // Filter to extended_45d and verify toolbar Mail Merge CSV exports only visible email-capable rows (Acme + Sample Analytics = 2)
    await page.click("#tracker-clear-selection-btn");
    await page.selectOption("#tracker-status-filter", "extended_45d");
    await expect(rows).toHaveCount(5);

    const [filteredDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#export-mailmerge-btn"),
    ]);
    const filteredCsv = fs.readFileSync(await filteredDownload.path(), "utf8");
    expect(filteredCsv).toContain("privacy@acme-people.example");
    expect(filteredCsv).toContain("dsar@sample-analytics.example");
    expect(filteredCsv).not.toContain("privacy@example-data.example"); // fulfilled, filtered out
    expect(filteredCsv).not.toContain("Manual Records Co"); // no email
    await expect(page.locator("#toast")).toContainText("Exported 2 request(s) to Mail Merge CSV.");

    // Bulk delete 2 selected rows (accept confirmation dialog)
    await page.selectOption("#tracker-status-filter", "");
    await expect(rows).toHaveCount(6);
    await emailRow1.locator("td").nth(2).click();
    await emailRow2.locator("td").nth(2).click();
    await expect(page.locator("#tracker-selected-count")).toHaveText("2 selected");
    page.once("dialog", (d) => d.accept());
    await page.click("#tracker-bulk-delete-btn");
    await expect(rows).toHaveCount(4);
    await expect(page.locator("#tracker-count-badge")).toHaveText("4");
    await expect(page.locator("#tracker-bulk-bar")).toBeHidden();
  });
});
