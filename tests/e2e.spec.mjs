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
    const bannerBox = await page.locator("#hb638-banner").boundingBox();
    const overviewBox = await page.locator("#overview-banner").boundingBox();
    expect(bannerBox && overviewBox && bannerBox.y < overviewBox.y, "HB 638 CTA banner must appear above Overview banner").toBe(true);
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

    // 2. Additive file import of CA CPPA CSV + Optery + markramm via Data & Imports tab
    await page.click('.mode-tab[data-view="imports"]');
    await expect(page.locator("#import-details")).toBeVisible();

    await page.setInputFiles("#registry-file-input", path.join(FIXTURES, "sample_ca_cppa.csv"));
    await expect(page.locator("#import-details")).toBeVisible();
    await expect(page.locator("#import-status-box")).toContainText("+3 new");
    await expect(page.locator("#import-status-box")).toContainText("1 merged");
    await page.click('.mode-tab[data-view="generator"]');
    await expect(page.locator("#broker-total-count")).toHaveText("(5)");

    await page.click('.mode-tab[data-view="imports"]');
    await page.setInputFiles("#registry-file-input", path.join(FIXTURES, "sample_optery.json"));
    await page.click('.mode-tab[data-view="generator"]');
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

  test("triage-aware alias recommendation and Record Email(s) to Delete", async ({ page }) => {
    await expect(page.locator("#tour-layer")).toBeVisible();
    await page.click("#tour-skip-btn");

    // Import 3 brokers: unreviewed, confirmed without email, confirmed with capitalized "Email_Address", and false_positive
    const payload = JSON.stringify([
      { name: "Cold Broker Inc", website: "https://cold.example" },
      {
        name: "Address Only Broker",
        website: "https://addr-only.example",
        exposure_status: "confirmed",
        exposed_fields: ["street_address", "phone"],
      },
      {
        name: "Email Exposed Broker",
        website: "https://email-exposed.example",
        exposure_status: "confirmed",
        exposed_fields: ["Email Address"],
      },
      {
        name: "Wrong Match Broker",
        website: "https://wrong.example",
        exposure_status: "false_positive",
      },
    ]);
    await page.fill("#hero-paste-textarea", payload);
    await page.click("#hero-import-btn");
    await expect(page.locator("#generator-workspace")).toBeVisible();

    await page.fill("#profile-name", "Pat Tester");
    await page.fill("#profile-email", "pat@example.com");
    await page.fill("#profile-city", "Richmond");

    // Confirm recommendation sits ABOVE the strategy picker
    const recBox = await page.locator("#alias-recommendation").boundingBox();
    const pickerBox = await page.locator("#alias-mode-group").boundingBox();
    expect(recBox && pickerBox && recBox.y < pickerBox.y, "Recommendation banner must appear above strategy picker").toBe(true);

    // 1. Unreviewed -> recommends alias, warns on Primary with quick Switch button
    await page.selectOption("#broker-select", "cold-example");
    await expect(page.locator("#alias-recommendation")).toContainText("avoid giving your primary email to an unverified broker");
    await page.click('#alias-mode-group button[data-alias-mode="primary"]');
    await expect(page.locator("#disclosure-warnings")).toContainText("avoid giving a broker a new identifier");
    await page.click('#alias-recommendation button:has-text("Switch to +alias")');
    await expect(page.locator('#alias-mode-group button[data-alias-mode="plus"]')).toHaveClass(/active/);

    // 2. Confirmed WITHOUT email tag -> still recommends alias
    await page.selectOption("#broker-select", "addr-only-example");
    await expect(page.locator("#alias-recommendation")).toContainText("email isn't tagged as exposed");
    await page.click('#alias-mode-group button[data-alias-mode="primary"]');
    await expect(page.locator("#disclosure-warnings")).toContainText("avoid giving a broker a new identifier");

    // Toggle email tag ON -> flips live to emerald "Primary is fine here" + softened warning
    await page.click('#exposed-field-tags button[data-field="email"]');
    await expect(page.locator("#alias-recommendation")).toHaveClass(/rec-ok/);
    await expect(page.locator("#alias-recommendation")).toContainText("Email confirmed exposed — Primary is fine here");
    await expect(page.locator("#disclosure-warnings")).toContainText("already confirmed exposed");
    await expect(page.locator("#disclosure-warnings")).not.toContainText("avoid giving a broker a new identifier");

    // 3. Imported "Email Address" normalizes to email -> emerald recommendation + Use Primary button
    await page.click('#alias-mode-group button[data-alias-mode="plus"]');
    await page.selectOption("#broker-select", "email-exposed-example");
    await expect(page.locator("#alias-recommendation")).toHaveClass(/rec-ok/);
    await expect(page.locator('#exposed-field-tags button[data-field="email"]')).toHaveClass(/active/);
    await page.click('#alias-recommendation button:has-text("Use Primary")');
    await expect(page.locator('#alias-mode-group button[data-alias-mode="primary"]')).toHaveClass(/active/);

    // 4. False positive -> red skip recommendation and warning
    await page.selectOption("#broker-select", "wrong-example");
    await expect(page.locator("#alias-recommendation")).toHaveClass(/rec-skip/);
    await expect(page.locator("#alias-recommendation")).toContainText("skip sending");
    await expect(page.locator("#disclosure-warnings")).toContainText("Marked False Positive");

    // 5. Strict exposure-matched optional identifiers & Record Email(s) to Delete
    await page.selectOption("#broker-select", "email-exposed-example");
    await page.click('#alias-mode-group button[data-alias-mode="override"]');
    await page.fill("#alias-override", "masked-reply@fastmail.fm");
    await expect(page.locator("#strict-optional-fields")).toBeChecked();
    await expect(page.locator("#disclosure-warnings")).toContainText("Match tip: This broker exposes Record Email(s) to Delete");

    await page.locator('details.accordion:has(#profile-record-emails) > summary').click();
    await expect(page.locator("#profile-record-emails")).toHaveAttribute("data-field-state", "nudge");
    await page.locator("#profile-record-emails").fill("masked-reply@fastmail.fm, pat@example.com, old-email@example.com");

    const preview = await page.locator("#live-preview-output").textContent();
    expect(preview).toContain("Contact / Request Email: masked-reply@fastmail.fm");
    expect(preview).toContain("Email(s) to Search & Delete: pat@example.com, old-email@example.com");
    await expect(page.locator("#profile-record-emails")).toHaveAttribute("data-field-state", "included");
    await expect(page.locator("#disclosure-warnings")).not.toContainText("isn't tagged as exposed");

    // On addr-only-example (email tag was turned ON in step 2; toggle it back OFF to verify strict omission)
    await page.selectOption("#broker-select", "addr-only-example");
    await expect(page.locator("#profile-record-emails")).toHaveAttribute("data-field-state", "included");
    await page.click('#exposed-field-tags button[data-field="email"]');
    const addrPreviewBefore = await page.locator("#live-preview-output").textContent();
    expect(addrPreviewBefore).not.toContain("Email(s) to Search & Delete:");
    await expect(page.locator("#profile-record-emails")).toHaveAttribute("data-field-state", "omitted");
    await expect(page.locator("#profile-phone")).toHaveAttribute("data-field-state", "nudge");
    await expect(page.locator("#disclosure-warnings")).toContainText("Street Address, Phone");

    await page.fill("#profile-phone", "804-555-0199");
    const addrPreviewAfter = await page.locator("#live-preview-output").textContent();
    expect(addrPreviewAfter).toContain("Phone: 804-555-0199");
    await expect(page.locator("#profile-phone")).toHaveAttribute("data-field-state", "included");
    await expect(page.locator("#profile-phone")).toHaveCSS("border-left-width", "3px");
    await expect(page.locator("#profile-phone")).toHaveCSS("border-left-color", "rgb(5, 150, 105)");
    await expect(page.locator("#disclosure-warnings")).not.toContainText("Phone number is included");

    // On cold-example (unreviewed), strict mode automatically omits Phone
    await page.selectOption("#broker-select", "cold-example");
    expect(await page.locator("#live-preview-output").textContent()).not.toContain("Phone: 804-555-0199");
    await expect(page.locator("#profile-phone")).toHaveAttribute("data-field-state", "omitted");
    await expect(page.locator("#profile-phone")).toHaveCSS("border-top-style", "dashed");

    // Turning strict mode OFF includes Phone everywhere and restores the warning
    await page.uncheck("#strict-optional-fields");
    expect(await page.locator("#live-preview-output").textContent()).toContain("Phone: 804-555-0199");
    await expect(page.locator("#profile-phone")).toHaveAttribute("data-field-state", "unconfirmed");
    await expect(page.locator("#profile-phone")).toHaveCSS("border-left-width", "3px");
    await expect(page.locator("#profile-phone")).toHaveCSS("border-left-color", "rgb(217, 119, 6)");
    await expect(page.locator("#disclosure-warnings")).toContainText("Phone number is included; remove it unless required");

    // Reset optional fields clears both phone and record emails
    await page.click("#reset-optional-btn");
    const previewAfterReset = await page.locator("#live-preview-output").textContent();
    expect(previewAfterReset).not.toContain("Email(s) to Search & Delete:");
    expect(previewAfterReset).not.toContain("Phone: 804-555-0199");

    // 6. Manual-only broker shows prominent red callout banner; enriching by name merges & refreshes live
    await expect(page.locator("#manual-lookup-banner")).toBeVisible();
    await expect(page.locator("#manual-lookup-banner")).toContainText("No Email or Opt-Out Portal on File");
    await expect(page.locator("#manual-lookup-banner")).toContainText("Search Opt-Out");
    await expect(page.locator("#manual-lookup-banner")).toContainText("Import Registry to Enrich");
    await expect(page.locator("#disclosure-warnings")).not.toContainText("No email or portal URL on file");

    // Click "Import Registry to Enrich" and paste a directory record matching by normalized name (different slug)
    await page.click('#manual-lookup-banner button:has-text("Import Registry to Enrich")');
    await expect(page.locator("#import-details")).toBeVisible();
    await page.fill(
      "#paste-import-textarea",
      JSON.stringify([
        {
          name: "Cold Broker",
          website: "https://coldbroker-enriched.example",
          privacy_email: "privacy@coldbroker-enriched.example",
        },
        {
          name: "Cold Broker",
          privacy_email: "contact@coldbroker-nameonly.example",
        },
      ])
    );
    await page.click("#paste-import-btn");
    await expect(page.locator("#toast")).toContainText("Current broker enriched!");
    await page.click('.mode-tab[data-view="generator"]');
    await expect(page.locator("#manual-lookup-banner")).toBeHidden();
    await expect(page.locator("#preview-meta")).toContainText("contact@coldbroker-nameonly.example");
    // Record #1 has a conflicting domain (coldbroker-enriched.example vs cold.example), so it stays distinct;
    // Record #2 has no domain, so it merges safely into Cold Broker Inc by normalized name.
    await expect(page.locator("#broker-total-count")).toHaveText("(5)");
  });

  test("portal broker workflow: hyperlinks, promoted CTA, quick-copy chips, inline sent logging, and broker tips", async ({ page }) => {
    await expect(page.locator("#tour-layer")).toBeVisible();
    await page.click("#tour-skip-btn");

    // Load 6 synthetic demo brokers and verify per-filter chip counts
    await page.click("#hero-load-demo-btn");
    await expect(page.locator('#intake-chips [data-filter-count="all"]')).toHaveText("(6)");
    await expect(page.locator('#intake-chips [data-filter-count="not_started"]')).toHaveText("(6)");
    await expect(page.locator('#intake-chips [data-filter-count="tracked"]')).toHaveText("(0)");
    await expect(page.locator('#intake-chips [data-filter-count="confirmed"]')).toHaveText("(0)");
    await expect(page.locator('#intake-chips [data-filter-count="parents"]')).toHaveText("(5)");
    await expect(page.locator('#intake-chips [data-filter-count="false_positive"]')).toHaveText("(0)");
    await expect(page.locator('#intake-chips [data-filter-count="email"]')).toHaveText("(3)");
    await expect(page.locator('#intake-chips [data-filter-count="web_form"]')).toHaveText("(4)");
    await expect(page.locator('#intake-chips [data-filter-count="manual"]')).toHaveText("(1)");
    await page.fill("#profile-name", "Pat Tester");
    await page.fill("#profile-email", "pat@example.com");
    await page.fill("#profile-city", "Richmond");

    // 1. Email + portal broker: slim civic banner, auto-collapsed overview, Recommended: Email First, & channel sub-tabs
    await expect(page.locator("#hb638-banner")).toHaveClass(/civic-slim/);
    await expect(page.locator("#overview-banner")).not.toHaveAttribute("open", "");
    await page.selectOption("#broker-select", "acme-people-example");
    await expect(page.locator("#selected-broker-card")).toContainText("Recommended: Email First");
    await expect(page.locator("#step3-channel-tabs")).toBeVisible();
    await expect(page.locator("#preview-meta")).toBeVisible();
    await expect(page.locator("#portal-workflow-panel")).toBeHidden();
    await expect(page.locator('#preview-meta .meta-copy-btn[data-meta-copy="to"]')).toBeVisible();
    await expect(page.locator('#preview-meta .meta-copy-btn[data-meta-copy="from"]')).toBeVisible();
    await expect(page.locator('#preview-meta .meta-copy-btn[data-meta-copy="subject"]')).toBeVisible();
    await expect(page.locator("#copy-preview-body-btn")).toBeVisible();
    // Switch to Web Portal Helper tab on dual-channel broker
    await page.click('#step3-channel-tabs [data-channel-tab="portal"]');
    await expect(page.locator("#portal-workflow-panel")).toBeVisible();
    await expect(page.locator("#preview-meta")).toBeHidden();
    await page.click('#step3-channel-tabs [data-channel-tab="email"]');
    await expect(page.locator('#selected-broker-card a.broker-link[href="https://acme-people.example"]')).toBeVisible();
    await expect(page.locator('#selected-broker-card a.broker-link[href="mailto:privacy%40acme-people.example"]')).toBeVisible();
    await expect(page.locator('#selected-broker-card a.broker-link[href="https://acme-people.example/suppression-center"]')).toBeVisible();
    await expect(page.locator("#export-actions")).not.toHaveClass(/portal-only-mode/);
    await expect(page.locator("#mailto-btn")).toBeVisible();
    await expect(page.locator("#portal-link-btn")).toHaveClass(/btn-subtle/);
    // Broker notes box present and collapsed by default on email+portal brokers
    await expect(page.locator("#broker-notes-box")).toBeVisible();
    await expect(page.locator("#broker-notes-box")).not.toHaveAttribute("open", "");

    // 2. Portal-only broker: promotes portal CTA to primary blue above Copy & auto-opens notes
    await page.selectOption("#broker-select", "demo-bg-example");
    await expect(page.locator("#export-actions")).toHaveClass(/portal-only-mode/);
    await expect(page.locator("#mailto-btn")).toBeHidden();
    await expect(page.locator("#portal-link-btn")).toHaveClass(/btn-primary/);
    await expect(page.locator("#portal-link-btn")).toHaveText(/Open Broker Opt-Out Portal/);
    const portalBtnBox = await page.locator("#portal-link-btn").boundingBox();
    const copyBtnBox = await page.locator("#copy-btn").boundingBox();
    expect(portalBtnBox && copyBtnBox && portalBtnBox.y < copyBtnBox.y, "Promoted portal CTA must appear above Copy button").toBe(true);
    await expect(page.locator("#broker-notes-box")).toHaveAttribute("open", "");
    await expect(page.locator("#broker-notes-content")).toContainText("Synthetic portal-only broker record.");

    // 3. Portal Quick-Copy chips respect strict optional identifier filtering
    await page.locator('details.accordion:has(#profile-phone) > summary').click();
    await page.fill("#profile-phone", "804-555-0100");
    await expect(page.locator("#portal-workflow-panel")).toBeVisible();
    await expect(page.locator('#portal-quick-copy-chips .copy-chip[data-copy-label="Name"]')).toBeVisible();
    await expect(page.locator('#portal-quick-copy-chips .copy-chip[data-copy-label="Email"]')).toBeVisible();
    await expect(page.locator('#portal-quick-copy-chips .copy-chip[data-copy-label="Location"]')).toContainText("Richmond, VA");
    await expect(page.locator('#portal-quick-copy-chips .copy-chip[data-copy-label="Phone"]')).toHaveCount(0);
    await expect(page.locator("#portal-strict-note")).toContainText("Strict mode hid 1 unconfirmed field");

    // Marking confirmed + phone reveals Phone chip, updates filter count & progress bar, and hides strict note
    await page.click('#triage-status-group button[data-triage="confirmed"]');
    await expect(page.locator('#intake-chips [data-filter-count="confirmed"]')).toHaveText("(1)");
    await expect(page.locator("#confirmed-progress-wrap")).toBeVisible();
    await expect(page.locator("#confirmed-progress-text")).toHaveText("0 / 1 submitted (0%)");
    await page.click('#exposed-field-tags button[data-field="phone"]');
    await expect(page.locator('#portal-quick-copy-chips .copy-chip[data-copy-label="Phone"]')).toContainText("804-555-0100");
    await expect(page.locator("#portal-strict-note")).toBeHidden();

    // Local-only Profile URL populates View link, Target Broker row, Quick-Copy chip, and notice body
    await page.fill("#triage-profile-url", "https://demo-bg.example/name/pat-tester-va");
    await expect(page.locator("#triage-profile-url-open")).toBeVisible();
    await expect(page.locator("#triage-profile-url-open")).toHaveAttribute("href", "https://demo-bg.example/name/pat-tester-va");
    await expect(page.locator('#selected-broker-card a.broker-link[href="https://demo-bg.example/name/pat-tester-va"]')).toBeVisible();
    await expect(page.locator('#portal-quick-copy-chips .copy-chip[data-copy-label="Profile URL"]')).toBeVisible();
    await expect(page.locator("#live-preview-output")).toContainText("Listing / Profile URL: https://demo-bg.example/name/pat-tester-va");

    // 4. Inline Save & Mark Sent (45d) logs portal submission ref and starts clock
    await page.fill("#portal-inline-ref", "Ticket #DBG-991");
    await expect(page.locator("#portal-submission-ref")).toHaveValue("Ticket #DBG-991");
    await page.click("#portal-mark-sent-btn");
    await expect(page.locator("#toast")).toContainText("Logged portal submission for Demo Background Checks — 45-day clock started");
    await expect(page.locator("#portal-inline-ref")).toHaveValue("");
    await expect(page.locator("#portal-submission-ref")).toHaveValue("");
    await expect(page.locator("#tracker-count-badge")).toHaveText("1");
    await expect(page.locator("#confirmed-progress-text")).toHaveText("1 / 1 submitted (100%)");
    // Request Generator immediately reflects the tracked submission in dropdown, card, and filter counts
    await expect(page.locator('#intake-chips [data-filter-count="not_started"]')).toHaveText("(5)");
    await expect(page.locator('#intake-chips [data-filter-count="tracked"]')).toHaveText("(1)");
    await expect(page.locator('#broker-select optgroup[label="Not Started (5)"]')).toHaveCount(1);
    await expect(page.locator('#broker-select optgroup[label="In Progress (1)"]')).toHaveCount(1);
    await expect(page.locator('#broker-select option[value="demo-bg-example"]')).toContainText("[✓ SENT]");
    await expect(page.locator("#selected-broker-card .broker-tracker-status")).toContainText("Request #1");
    await expect(page.locator("#selected-broker-card .broker-tracker-status")).toContainText("Ref: Ticket #DBG-991");
    await expect(page.locator("#selected-broker-card .broker-tracker-status")).toContainText("45d left");
    await page.click('#selected-broker-card .broker-tracker-status button:has-text("Manage Request")');
    await expect(page.locator("#request-modal")).toBeVisible();
    await expect(page.locator("#request-modal")).toContainText("Submitted via web portal (ref: Ticket #DBG-991)");
    await page.click("#modal-close-btn");

    // Next Portal button & keyboard shortcut (N) jump to next untracked portal broker
    await expect(page.locator("#portal-next-btn")).toBeVisible();
    await page.click("#portal-next-btn");
    await expect(page.locator("#broker-select")).toHaveValue("acme-people-example");
    await page.click('#step3-channel-tabs [data-channel-tab="portal"]');
    await expect(page.locator('#portal-quick-copy-chips .copy-chip-key').first()).toHaveText("1");
    await page.locator("#portal-workflow-panel").click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("n");
    await expect(page.locator("#broker-select")).toHaveValue("acme-lookup-example");
    await page.keyboard.press("r");
    await expect(page.locator("#portal-inline-ref")).toBeFocused();

    // Verify suppression-center portal label promotion on white-label broker
    await page.selectOption("#broker-select", "acme-lookup-example");
    await expect(page.locator("#portal-link-btn")).toHaveClass(/btn-primary/);
    await expect(page.locator("#portal-link-btn")).toHaveText(/Open Suppression Center Portal/);

    // Verify logged portal request in Tracker modal
    await page.click('.mode-tab[data-view="tracker"]');
    const row = page.locator("#tracker-tbody tr").first();
    await expect(row).toContainText("Demo Background Checks");
    await expect(row).toContainText("sent");
    await expect(row).toContainText("web form");
    await expect(row).toContainText("45d left");
    await row.locator('button:has-text("Manage")').click();
    await expect(page.locator("#request-modal")).toContainText("Ref: Ticket #DBG-991");
    await expect(page.locator("#request-modal")).toContainText("Submitted via web portal (ref: Ticket #DBG-991)");
    await page.click("#modal-close-btn");

    // Reloading on #tracker stays on Tracked Requests
    await page.reload();
    await expect(page.locator("#view-tracker")).toBeVisible();
    await page.click('.mode-tab[data-view="generator"]');

    // Reloading on Generator selects the first alphabetical broker in Not Started (and keeps groups sorted A-Z)
    await page.reload();
    // With tracked requests present, reload defaults to Tracked Requests; switch to Generator to check broker selection
    await expect(page.locator("#view-tracker")).toBeVisible();
    await page.click('.mode-tab[data-view="generator"]');
    await expect(page.locator('#intake-chips .chip[data-filter="all"]')).toHaveClass(/active/);
    await expect(page.locator("#broker-select")).toHaveValue("acme-people-example");
    const notStartedLabels = await page.locator('#broker-select optgroup[label="Not Started (5)"] option').allTextContents();
    expect(notStartedLabels[0]).toContain("Acme People Search LLC");
    expect(notStartedLabels[1]).toContain("Acme Quick Lookup");
    expect(notStartedLabels[2]).toContain("Example Data Corp");
    expect(notStartedLabels[3]).toContain("Manual Records Co");
    expect(notStartedLabels[4]).toContain("Sample Analytics Inc");

    // Marking an untracked broker as Confirmed preselects Confirmed, AND valid identity starts Step 2 collapsed
    await page.selectOption("#broker-select", "example-data-example");
    await page.click('#triage-status-group button[data-triage="confirmed"]');
    await page.reload();
    await page.click('.mode-tab[data-view="generator"]');
    await expect(page.locator('#intake-chips .chip[data-filter="confirmed"]')).toHaveClass(/active/);
    await expect(page.locator("#broker-select")).toHaveValue("example-data-example");
    await expect(page.locator("#identity-summary-pill")).toBeVisible();
    await expect(page.locator("#identity-summary-pill")).toContainText("Pat Tester");
    await expect(page.locator("#identity-form-body")).toBeHidden();
    await page.click("#identity-edit-btn");
    await expect(page.locator("#identity-form-body")).toBeVisible();
    await page.click("#identity-collapse-btn");
    await expect(page.locator("#identity-summary-pill")).toBeVisible();
  });

  test("small viewport shows top banners and desktop-only notice without launching tour", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => localStorage.clear());
    await page.reload();

    await expect(page.locator("#hb638-banner")).toBeVisible();
    await expect(page.locator("#overview-banner")).toBeVisible();
    await expect(page.locator("#mobile-notice")).toBeVisible();
    await expect(page.locator("#mobile-notice")).toContainText("Best opened on a larger screen");
    await expect(page.locator(".mode-bar")).toBeHidden();
    await expect(page.locator("#view-generator")).toBeHidden();
    await expect(page.locator("#view-tracker")).toBeHidden();
    await page.waitForTimeout(350);
    await expect(page.locator("#tour-layer")).toBeHidden();

    // HB 638 email modal still works on mobile
    await page.click("#open-hb638-email-btn");
    await expect(page.locator("#hb638-modal")).toBeVisible();
    await page.click("#hb638-modal-close-btn");

    // Widening viewport restores workspace cleanly
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.locator("#mobile-notice")).toBeHidden();
    await expect(page.locator(".mode-bar")).toBeVisible();
    await expect(page.locator("#view-imports")).toBeVisible();
  });

  test("statutory rights, notice modes, request date, non-VA guard, and .eml/.md/.json downloads", async ({ page }) => {
    await expect(page.locator("#tour-layer")).toBeVisible();
    await page.click("#tour-skip-btn");

    await page.click("#hero-load-demo-btn");
    await page.fill("#profile-name", "Virginia Consumer");
    await page.fill("#profile-email", "va@example.net");
    await page.fill("#profile-city", "Charlottesville");
    await page.fill("#profile-zip", "22901");

    // 1. Statutory rights selector: Delete Only vs Opt-Out Only vs Delete + Opt-Out
    await page.selectOption("#request-type-select", "delete");
    let preview = await page.locator("#live-preview-output").textContent();
    expect(preview).toContain("Right to Delete (Va. Code § 59.1-577(A)(3))");
    expect(preview).not.toContain("Right to Opt Out (Va. Code § 59.1-577(A)(5))");

    await page.selectOption("#request-type-select", "opt_out");
    preview = await page.locator("#live-preview-output").textContent();
    expect(preview).toContain("1. Right to Opt Out (Va. Code § 59.1-577(A)(5))");
    expect(preview).not.toContain("Right to Delete (Va. Code § 59.1-577(A)(3))");

    await page.selectOption("#request-type-select", "delete_and_opt_out");

    // 2. Request date recalculates 45-day deadline badge
    await page.fill("#request-date", "2026-01-01");
    await expect(page.locator("#deadline-badge")).toHaveText("DUE 2026-02-15 • 45 DAYS");

    // 3. Overdue (followup) and Appeal (60d) modes + appeal basis
    await page.click('#notice-mode-group [data-mode="followup"]');
    await expect(page.locator("#deadline-badge")).toContainText("OVERDUE FOLLOW-UP");
    await expect(page.locator("#live-preview-output")).toContainText("statutory response deadline was 2026-02-15");
    await expect(page.locator("#live-preview-output")).toContainText("Va. Code § 59.1-584");

    await page.click('#notice-mode-group [data-mode="appeal"]');
    await expect(page.locator("#deadline-badge")).toHaveText("APPEAL DUE 2026-03-02 • 60 DAYS");
    await page.locator('details.accordion:has(#appeal-reason) > summary').click();
    await page.fill("#appeal-reason", "No written explanation provided for denial.");
    await expect(page.locator("#live-preview-output")).toContainText("No written explanation provided for denial.");
    await expect(page.locator("#live-preview-output")).toContainText("Va. Code § 59.1-577(C)");

    // 4. Non-VA state warning and Save guard
    await page.fill("#profile-state", "CA");
    await expect(page.locator("#va-state-warning")).toBeVisible();
    await page.click("#save-tracker-btn");
    await expect(page.locator("#toast")).toContainText("set State to VA");
    await expect(page.locator("#tracker-count-badge")).toHaveText("0");
    await page.fill("#profile-state", "VA");
    await expect(page.locator("#va-state-warning")).toBeHidden();

    // 5. Real file downloads: .eml, AG .md, AG .json
    await page.click('#notice-mode-group [data-mode="initial"]');
    const [emlDl] = await Promise.all([page.waitForEvent("download"), page.click("#download-btn")]);
    expect(emlDl.suggestedFilename()).toBe("vcdpa-drop-acme-people-example.eml");
    const emlBody = fs.readFileSync(await emlDl.path(), "utf8");
    expect(emlBody).toContain("To: privacy@acme-people.example");
    expect(emlBody).toContain("X-VCDPA-Drop-Broker: acme-people-example");

    await page.click('#notice-mode-group [data-mode="ag_packet"]');
    await expect(page.locator("#download-label")).toHaveText("Download Complaint (.md)");
    const [mdDl] = await Promise.all([page.waitForEvent("download"), page.click("#download-btn")]);
    expect(mdDl.suggestedFilename()).toBe("va-ag-complaint-acme-people-example.md");
    const mdText = fs.readFileSync(await mdDl.path(), "utf8");
    expect(mdText).toContain("# Virginia Attorney General VCDPA Complaint Packet");
    expect(mdText).toContain("Virginia Consumer");

    await page.locator('label.format-opt:has(input[value="json"])').click();
    const [jsonDl] = await Promise.all([page.waitForEvent("download"), page.click("#download-btn")]);
    expect(jsonDl.suggestedFilename()).toBe("va-ag-complaint-acme-people-example.json");
    const jsonData = JSON.parse(fs.readFileSync(await jsonDl.path(), "utf8"));
    expect(jsonData.statute).toBe("Va. Code § 59.1-575 et seq.");
    expect(jsonData.complainant.city).toBe("Charlottesville");
  });

  test("search, filter chips, banner persistence, and full backup export/import round-trip", async ({ page }) => {
    await expect(page.locator("#tour-layer")).toBeVisible();
    await page.click("#tour-skip-btn");

    await page.click("#hero-load-demo-btn");
    await page.fill("#profile-name", "Backup Tester");
    await page.fill("#profile-email", "backup@example.net");
    await page.fill("#profile-city", "Norfolk");

    // 1. Filter chips narrow visible brokers accurately
    await page.click('#intake-chips .chip[data-filter="parents"]');
    await expect(page.locator("#broker-select option")).toHaveCount(5);
    await page.click('#intake-chips .chip[data-filter="email"]');
    await expect(page.locator("#broker-select option")).toHaveCount(3);
    await page.click('#intake-chips .chip[data-filter="web_form"]');
    await expect(page.locator("#broker-select option")).toHaveCount(4);
    await page.click('#intake-chips .chip[data-filter="manual"]');
    await expect(page.locator("#broker-select option")).toHaveCount(1);
    await expect(page.locator("#broker-select")).toHaveValue("manual-records-example");
    await page.click('#intake-chips .chip[data-filter="all"]');

    // 2. Search input filters by name / domain
    await page.fill("#broker-search-input", "sample-analytics");
    await expect(page.locator("#broker-select option")).toHaveCount(1);
    await expect(page.locator("#broker-select")).toHaveValue("sample-analytics-example");
    await page.fill("#broker-search-input", "");

    // 3. Overview auto-collapses when brokers load; explicit toggle + HB 638 dismiss persist across reload
    await expect(page.locator("#overview-banner")).not.toHaveAttribute("open", "");
    await page.locator("#overview-banner summary").click();
    await expect(page.locator("#overview-banner")).toHaveAttribute("open", "");
    await page.click("#dismiss-hb638-banner-btn");
    await page.reload();
    await expect(page.locator("#overview-banner")).toHaveAttribute("open", "");
    await expect(page.locator("#hb638-banner")).toBeHidden();

    // 4. Save 1 request, export JSON backup, full reset, then restore backup
    await page.click("#save-tracker-btn");
    await page.click('.mode-tab[data-view="tracker"]');
    const [backupDl] = await Promise.all([page.waitForEvent("download"), page.click("#export-backup-btn")]);
    expect(backupDl.suggestedFilename()).toMatch(/^vcdpa-drop-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const backupPath = await backupDl.path();

    // Full reset clears everything back to onboarding hero
    await page.click("#tracker-reset-app-btn");
    await page.click("#reset-select-all-btn");
    await page.click("#reset-confirm-btn");
    await expect(page.locator("#empty-import-hero")).toBeVisible();
    await expect(page.locator("#tracker-count-badge")).toHaveText("0");

    // Load demo to access tracker or import directly? Import backup from Tracker tab!
    await page.click('.mode-tab[data-view="tracker"]');
    await page.setInputFiles("#import-backup-input", backupPath);
    await expect(page.locator("#toast")).toContainText("Backup restored");
    await expect(page.locator("#tracker-tbody tr")).toHaveCount(1);
    await expect(page.locator("#tracker-count-badge")).toHaveText("1");
    await page.click('.mode-tab[data-view="generator"]');
    await expect(page.locator("#profile-name")).toHaveValue("Backup Tester");
    await expect(page.locator("#broker-total-count")).toHaveText("(6)");
  });

  test("tracker status filter, modal actions (Load in Generator, .eml, delete), and preview copy buttons", async ({ page }) => {
    await expect(page.locator("#tour-layer")).toBeVisible();
    await page.click("#tour-skip-btn");

    await page.click("#hero-load-demo-btn");
    await page.fill("#profile-name", "Morgan Lee");
    await page.fill("#profile-email", "morgan@example.net");
    await page.fill("#profile-city", "Alexandria");

    // 1. Per-field preview clipboard copy buttons + Copy Body
    await page.selectOption("#broker-select", "acme-people-example");
    await page.click('#preview-meta .meta-copy-btn[data-meta-copy="to"]');
    await expect(page.locator("#toast")).toContainText("To copied to clipboard.");
    await page.click('#preview-meta .meta-copy-btn[data-meta-copy="subject"]');
    await expect(page.locator("#toast")).toContainText("Subject copied to clipboard.");
    await page.click("#copy-preview-body-btn");
    await expect(page.locator("#toast")).toContainText("Message body copied to clipboard.");

    // 2. Save 2 requests (one draft, one sent with auto-advance enabled)
    await page.click("#save-tracker-btn");
    await page.selectOption("#broker-select", "demo-bg-example");
    await page.check("#portal-auto-advance");
    await page.click("#portal-mark-sent-btn");
    await expect(page.locator("#broker-select")).toHaveValue("acme-lookup-example");

    // 3. Filter tracker by status
    await page.click('.mode-tab[data-view="tracker"]');
    await expect(page.locator("#tracker-tbody tr")).toHaveCount(2);
    await page.selectOption("#tracker-status-filter", "sent");
    await expect(page.locator("#tracker-tbody tr")).toHaveCount(1);
    await expect(page.locator("#tracker-tbody tr").first()).toContainText("Demo Background Checks");
    await page.selectOption("#tracker-status-filter", "draft");
    await expect(page.locator("#tracker-tbody tr")).toHaveCount(1);
    await expect(page.locator("#tracker-tbody tr").first()).toContainText("Acme People Search LLC");

    // 4. Manage modal: Download .eml, Load in Generator, and Delete request
    await page.locator("#tracker-tbody tr").first().locator('button:has-text("Manage")').click();
    const [modalEml] = await Promise.all([
      page.waitForEvent("download"),
      page.click('#request-modal button:has-text("Download .eml")'),
    ]);
    expect(modalEml.suggestedFilename()).toMatch(/^vcdpa-drop-request-\d+-acme-people-example\.eml$/);

    await page.click('#request-modal button:has-text("Load in Generator")');
    await expect(page.locator("#view-generator")).toBeVisible();
    await expect(page.locator("#broker-select")).toHaveValue("acme-people-example");

    await page.click('.mode-tab[data-view="tracker"]');
    await page.selectOption("#tracker-status-filter", "");
    await page.locator("#tracker-tbody tr").filter({ hasText: "Acme People Search LLC" }).locator('button:has-text("Manage")').click();
    await page.click('#request-modal button:has-text("Delete request from local tracker")');
    await expect(page.locator("#tracker-tbody tr")).toHaveCount(1);
    await expect(page.locator("#tracker-count-badge")).toHaveText("1");
  });

  test("extension CustomEvent bridge emits state changes, reset, and live external-update reload", async ({ page }) => {
    await expect(page.locator("#tour-layer")).toBeVisible();
    await page.click("#tour-skip-btn");

    await page.evaluate(() => {
      window.__bridgeEvents = [];
      window.addEventListener("vcdpa-drop:state-changed", (e) => window.__bridgeEvents.push(["changed", e.detail?.key]));
      window.addEventListener("vcdpa-drop:reset", (e) => window.__bridgeEvents.push(["reset", e.detail?.cleared || []]));
    });

    await page.click("#hero-load-demo-btn");
    await page.fill("#profile-name", "Bridge Tester");
    await page.fill("#profile-email", "bridge@example.net");
    await page.fill("#profile-city", "Richmond");

    const changed = await page.evaluate(() => window.__bridgeEvents);
    expect(changed.some(([t, k]) => t === "changed" && k === "vcdpa_drop_brokers_v1")).toBe(true);
    expect(changed.some(([t, k]) => t === "changed" && k === "vcdpa_drop_profile_v1")).toBe(true);

    // Simulate companion extension writing back a profile_url + sent request and firing external-update
    await page.selectOption("#broker-select", "demo-bg-example");
    await page.evaluate(() => {
      const exposures = JSON.parse(localStorage.getItem("vcdpa_drop_exposures_v1") || "{}");
      exposures["demo-bg-example"] = {
        broker_slug: "demo-bg-example",
        status: "confirmed",
        discovery_source: "extension",
        discovered_at: "2026-12-26",
        exposed_fields: [],
        evidence_note: "",
        profile_url: "https://demo-bg.example/name/bridge-tester-va",
      };
      localStorage.setItem("vcdpa_drop_exposures_v1", JSON.stringify(exposures));

      const requests = JSON.parse(localStorage.getItem("vcdpa_drop_requests_v1") || "[]");
      requests.unshift({
        id: 1,
        broker_slug: "demo-bg-example",
        broker_name: "Demo Background Checks",
        request_type: "delete_and_opt_out",
        status: "sent",
        channel: "web_form",
        portal_submission_ref: "EXT-9001",
        sender_email: "bridge+vcdpa-drop-demo-bg-example@example.net",
        recipient: "",
        subject: "VCDPA Request",
        body: "Test",
        created_at: "2026-12-26T12:00:00Z",
        sent_at: "2026-12-26T12:00:00Z",
        due_date: "2027-02-09",
        extended: false,
        events: [],
      });
      localStorage.setItem("vcdpa_drop_requests_v1", JSON.stringify(requests));
      window.dispatchEvent(new CustomEvent("vcdpa-drop:external-update"));
    });

    await expect(page.locator("#tracker-count-badge")).toHaveText("1");
    await expect(page.locator("#selected-broker-card .broker-tracker-status")).toContainText("Ref: EXT-9001");
    await expect(page.locator('#selected-broker-card a.broker-link[href="https://demo-bg.example/name/bridge-tester-va"]')).toBeVisible();

    // Verify reset emits vcdpa-drop:reset
    await page.click("#topbar-reset-app-btn");
    await page.click("#reset-select-all-btn");
    await page.click("#reset-confirm-btn");
    const eventsAfterReset = await page.evaluate(() => window.__bridgeEvents);
    expect(eventsAfterReset.some(([t]) => t === "reset")).toBe(true);
  });

  test("Data & Imports SHA-256 history, Broker Directory grouping/sorting, and Tracker Mixed-status sync", async ({ page }) => {
    await expect(page.locator("#tour-layer")).toBeVisible();
    await page.click("#tour-skip-btn");

    // 1. Data & Imports is left-most and initial default when 0 brokers loaded
    await expect(page.locator(".mode-tab").first()).toHaveAttribute("data-view", "imports");
    await expect(page.locator("#view-imports")).toBeVisible();

    const familyPayload = JSON.stringify([
      { name: "Intelius", website: "https://intelius.com", opt_out_url: "https://intelius.com/opt-out", exposure_status: "confirmed" },
      { name: "TruthFinder", website: "https://truthfinder.com", opt_out_url: "https://truthfinder.com/opt-out", exposure_status: "confirmed" },
      { name: "PublicDataCheck", website: "https://publicdatacheck.com/help-center/privacy-requests", opt_out_url: "https://publicdatacheck.com/help-center/privacy-requests", exposure_status: "confirmed" },
      { name: "PublicRecordReports", website: "https://publicrecordreports.com/help-center/privacy-requests", opt_out_url: "https://publicrecordreports.com/help-center/privacy-requests", exposure_status: "unreviewed" },
    ]);
    await page.fill("#hero-paste-textarea", familyPayload);
    await page.click("#hero-import-btn");
    await expect(page.locator("#view-generator")).toBeVisible();

    // Re-import exact same payload in Data & Imports -> duplicate hash badge appears
    await page.click('.mode-tab[data-view="imports"]');
    await expect(page.locator("#imports-tbody tr")).toHaveCount(1);
    await page.fill("#paste-import-textarea", familyPayload);
    await page.click("#paste-import-btn");
    await expect(page.locator("#imports-tbody tr")).toHaveCount(2);
    await expect(page.locator("#imports-tbody tr").first()).toContainText("Duplicate hash (already imported)");

    // 2. Broker Directory tab: Group by Family, Show grouped first, sorting, and Load ->
    await page.click('.mode-tab[data-view="directory"]');
    await expect(page.locator("#view-directory")).toBeVisible();
    await expect(page.locator("#dir-group-families")).toBeChecked();
    await expect(page.locator("#dir-grouped-first")).toBeChecked();
    await expect(page.locator("#directory-tbody")).toContainText("PeopleConnect (2 brokers)");
    await expect(page.locator("#directory-tbody")).toContainText("National Data Analytics / SpyFly (2 brokers)");

    await page.click('.dir-sort-btn[data-dir-sort="name"]');
    await expect(page.locator('.dir-sort-btn[data-dir-sort="name"] .sort-ind')).toHaveText("▲");
    await page.click('.dir-sort-btn[data-dir-sort="name"]');
    await expect(page.locator('.dir-sort-btn[data-dir-sort="name"] .sort-ind')).toHaveText("▼");

    await page.locator('#directory-tbody tr:has-text("Intelius") button:has-text("Load →")').click();
    await expect(page.locator("#view-generator")).toBeVisible();
    await expect(page.locator("#selected-broker-card")).toContainText("Intelius");

    // 3. Log two different statuses for Intelius & TruthFinder -> Mixed statuses + Set Group Status in Tracker
    await page.fill("#profile-name", "Pat Tester");
    await page.fill("#profile-email", "pat@example.com");
    await page.fill("#profile-city", "Richmond");

    await page.click("#portal-cascade-siblings");
    await page.click("#portal-mark-sent-btn");
    await page.selectOption("#broker-select", "truthfinder-com");
    await page.click("#save-tracker-btn");

    await page.click('.mode-tab[data-view="tracker"]');
    await expect(page.locator("#tracker-funnel")).toBeVisible();
    await expect(page.locator("#funnel-legend")).toContainText("1 Active Clock");
    await expect(page.locator("#tracker-tbody")).toContainText("Mixed statuses");

    // Quick filter Due / Overdue pill shows 0 initially and restores on All
    await page.click('#tracker-quick-chips [data-tfilter="due_overdue"]');
    await expect(page.locator("#tracker-tbody")).toContainText("No tracked requests yet");
    await page.click('#tracker-quick-chips [data-tfilter=""]');
    await expect(page.locator("#tracker-tbody")).toContainText("Mixed statuses");

    // Reloading root URL with tracked requests defaults to Tracked Requests
    await page.goto("/");
    await expect(page.locator("#view-tracker")).toBeVisible();

    // Set Group Status syncs TruthFinder (draft) -> sent
    await page.locator(".family-sync-select").selectOption("sent");
    await page.click('button:has-text("Set Group Status")');
    await expect(page.locator("#tracker-tbody")).not.toContainText("Mixed statuses");
  });

  test("auto-recommends Chrome Web Store extension on Chromium desktop and hides when dismissed or installed", async ({ page }) => {
    await page.click("#tour-skip-btn");
    const banner = page.locator("#cws-promo-banner");
    await expect(banner).toBeVisible();
    await expect(banner.locator('a[href*="fbcoehpanfdfhalkpiopkobnmnpkibgp"]')).toBeVisible();

    // Hides automatically when extension content-bridge signals presence
    await page.evaluate(() => {
      document.documentElement.dataset.vcdpaDropExtension = "1";
      window.dispatchEvent(new CustomEvent("vcdpa-drop:extension-ready"));
    });
    await expect(banner).toBeHidden();

    // Dismiss persists across reload
    await page.evaluate(() => {
      delete document.documentElement.dataset.vcdpaDropExtension;
      window.dispatchEvent(new CustomEvent("vcdpa-drop:extension-ready"));
    });
    await expect(banner).toBeVisible();
    await page.click("#dismiss-cws-banner-btn");
    await expect(banner).toBeHidden();
    await page.reload();
    await expect(banner).toBeHidden();
  });
});
