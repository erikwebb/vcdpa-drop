import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const js = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");

test("core static files exist and are non-empty", () => {
  for (const rel of ["index.html", "styles.css", "app.js", "LICENSE"]) {
    const filePath = path.join(ROOT, rel);
    assert.ok(fs.existsSync(filePath), `Missing required file: ${rel}`);
    assert.ok(fs.statSync(filePath).size > 100, `File unexpectedly small: ${rel}`);
  }
});

test("app.js passes Node syntax check", () => {
  execFileSync(process.execPath, ["--check", path.join(ROOT, "app.js")], { stdio: "pipe" });
});

test("strict CSP guarantees zero outbound network requests", () => {
  const match = html.match(/<meta\s+http-equiv=["']Content-Security-Policy["']\s+content="([^"]+)"/i);
  assert.ok(match, "Strict Content-Security-Policy meta tag is required.");
  const csp = match[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src 'none'/);
  const scriptSrc = csp.match(/script-src[^;]+/);
  assert.ok(scriptSrc, "CSP must specify script-src.");
  assert.match(scriptSrc[0], /'self'/);
  assert.doesNotMatch(scriptSrc[0], /unsafe-inline/);
});

test("no external CDNs or inline <script> blocks exist", () => {
  assert.doesNotMatch(html, /<script[^>]+src=["']https?:\/\//i, "External script CDNs are not allowed.");
  assert.doesNotMatch(html, /<link[^>]+href=["']https?:\/\//i, "External stylesheet CDNs are not allowed.");
  const inlineScripts = html.match(/<script(?![^>]*\bsrc=)[^>]*>/gi) ?? [];
  assert.deepEqual(inlineScripts, [], "Inline <script> blocks violate script-src 'self'.");
});

test("no server or API references remain", () => {
  for (const marker of ["/api/", "Self-Hosted Sync", "sync-modal", "serverApi"]) {
    assert.equal(html.includes(marker), false, `Unexpected backend reference in index.html: ${marker}`);
    assert.equal(js.includes(marker), false, `Unexpected backend reference in app.js: ${marker}`);
  }
});

test("relative asset paths resolve", () => {
  assert.ok(html.includes('href="./styles.css"'));
  assert.ok(html.includes('src="./app.js"'));
});

test("all DOM IDs referenced via $() in app.js exist in index.html", () => {
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const jsIds = new Set([...js.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]));
  const missing = [...jsIds].filter((id) => !htmlIds.has(id)).sort();
  assert.deepEqual(missing, [], `app.js references missing HTML IDs: ${missing.join(", ")}`);
});

test("required VCDPA statutory citations are present", () => {
  for (const citation of [
    "59.1-575",
    "59.1-577(A)(3)",
    "59.1-577(A)(5)",
    "59.1-577(B)(1)",
    "59.1-577(C)",
    "59.1-584",
  ]) {
    assert.ok(js.includes(citation), `Missing VCDPA citation in app.js: ${citation}`);
  }
});

test("exposure workflow features are wired up", () => {
  for (const key of [
    "parent_controller_slug",
    "suppression_portal_url",
    "sender_email_override",
    "portal_submission_ref",
    "exposure_status",
    "exposed_fields",
    "LLM_CONVERSION_PROMPT",
    "false_positive",
  ]) {
    assert.ok(js.includes(key), `Missing exposure workflow support in app.js: ${key}`);
  }
  for (const id of [
    "empty-import-hero",
    "generator-workspace",
    "hero-dropzone",
    "hero-paste-textarea",
    "hero-import-btn",
    "hero-copy-prompt-btn",
    "triage-panel",
    "triage-status-group",
    "exposed-field-tags",
    "copy-llm-prompt-btn",
    "paste-import-textarea",
    "alias-override",
    "portal-submission-ref",
    "llm-prompt-modal",
    "llm-prompt-textarea",
    "llm-prompt-modal-close-btn",
    "llm-prompt-modal-copy-btn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing exposure workflow DOM element: ${id}`);
  }
});

test("interactive clickthrough guide is wired up", () => {
  for (const id of [
    "start-tour-btn",
    "tour-layer",
    "tour-backdrop",
    "tour-spotlight",
    "tour-popover",
    "tour-step-counter",
    "tour-title",
    "tour-body",
    "tour-tip",
    "tour-dots",
    "tour-skip-btn",
    "tour-prev-btn",
    "tour-next-btn",
    "tour-close-btn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing guide element: ${id}`);
  }
  assert.ok(js.includes("ONBOARD_TOUR_STEPS"), "ONBOARD_TOUR_STEPS missing from app.js");
  assert.ok(js.includes("WORKSPACE_TOUR_STEPS"), "WORKSPACE_TOUR_STEPS missing from app.js");
});

test("ui reset controls are wired up", () => {
  assert.ok(html.includes('id="topbar-reset-app-btn"'));
  assert.ok(html.includes('id="tracker-reset-app-btn"'));
  assert.ok(html.includes('id="footer-reset-app-btn"'));
  assert.ok(html.includes('id="reset-modal"'));
  assert.ok(js.includes("function openResetModal()"));
  assert.ok(js.includes("function applySelectiveReset("));
});

test("verified external registry download links are present", () => {
  for (const url of [
    "https://cppa.ca.gov/data_broker_registry/",
    "https://github.com/optery/optery-data-brokers-directory",
    "https://github.com/markramm/data-broker-registry",
    "https://www.oag.state.va.us/consumer-protection/index.php/file-a-complaint",
    "https://lis.virginia.gov/bill-details/20261/HB638",
    "https://whosmy.vga.virginia.gov/",
    "https://privacy.ca.gov/drop/",
    "https://www.kanary.com/",
    "https://www.optery.com/",
  ]) {
    assert.ok(html.includes(url), `Missing verified external URL: ${url}`);
  }
  assert.ok(js.includes("https://privacy.ca.gov/drop/"), "Missing CA DROP URL in legislator email template");
  assert.equal(html.includes("erikwebb.github.io"), false, "Use https://erikwebb.net/ instead of erikwebb.github.io");
  assert.ok(html.includes("https://erikwebb.net/"), "Missing https://erikwebb.net/ linkback");
  assert.ok(html.includes('id="export-mailmerge-btn"'), "Missing Mail Merge CSV export button");
  assert.ok(html.includes('id="tracker-bulk-bar"'), "Missing Tracked Requests bulk action bar");
  assert.ok(html.includes('id="tracker-select-all"'), "Missing Tracked Requests select-all checkbox");
  assert.ok(html.includes('id="copy-community-stats-btn"'), "Missing anonymized community stats button");
  assert.ok(html.includes('id="hb638-modal"'), "Missing HB 638 email composer modal");
  assert.ok(html.includes('id="open-hb638-email-btn"'), "Missing Send an Email button on HB 638 banner");
  assert.ok(html.includes('id="profile-record-emails"'), "Missing Record Email(s) to Delete input");
  assert.ok(html.includes('id="alias-recommendation"'), "Missing triage-aware alias recommendation banner");
  assert.ok(html.includes('id="strict-optional-fields"'), "Missing strict optional fields toggle");
  assert.ok(html.includes('id="manual-lookup-banner"'), "Missing prominent manual-only broker banner");
  assert.ok(html.includes('id="portal-workflow-panel"'), "Missing portal quick-copy & inline submission panel");
  assert.ok(html.includes('id="portal-inline-ref"'), "Missing inline portal reference input");
  assert.ok(html.includes('id="portal-mark-sent-btn"'), "Missing inline Save & Mark Sent (45d) button");
  assert.ok(html.includes('id="broker-notes-box"'), "Missing collapsible Broker Opt-Out Tips box");
  assert.ok(js.includes("function resolveOptionalIdentifiers("), "Missing resolveOptionalIdentifiers helper");
  assert.ok(js.includes("function renderPortalWorkflow("), "Missing renderPortalWorkflow helper");
  assert.ok(js.includes("function saveAndMarkPortalSent("), "Missing saveAndMarkPortalSent helper");
  assert.ok(js.includes("remains deleted"), "Missing ongoing suppression wording");
  assert.ok(js.includes("re-added after deletion"), "Missing future re-ingestion suppression wording");
  assert.match(html, /id="mailto-btn"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/, "mailto-btn must open in new window/tab");
  assert.match(html, /id="hb638-mailto-btn"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/, "hb638-mailto-btn must open in new window/tab");
  assert.ok(html.includes('id="mobile-notice"'), "Missing small-viewport notice");
  assert.ok(html.includes('id="mobile-copy-link-btn"'), "Missing mobile copy link button");
  assert.ok(html.includes('id="portal-popup-btn"'), "Missing side-by-side portal popup button");
  assert.ok(html.includes('id="portal-next-btn"'), "Missing Next Portal button");
  assert.ok(js.includes("function parseRecordEmails("), "Missing parseRecordEmails helper");
  assert.ok(js.includes("function getAliasRecommendation("), "Missing getAliasRecommendation helper");
  assert.ok(js.includes("function getDisclosureWarnings("), "Missing getDisclosureWarnings helper");
});

test("GitHub Sponsors links and FUNDING.yml are wired cleanly", () => {
  const fundingPath = path.join(ROOT, ".github", "FUNDING.yml");
  assert.ok(fs.existsSync(fundingPath), "Missing .github/FUNDING.yml");
  const funding = fs.readFileSync(fundingPath, "utf8");
  assert.match(funding, /^github:\s*erikwebb\s*$/m, "FUNDING.yml must configure github: erikwebb");

  const sponsorLinks = [
    ...html.matchAll(/<a\b[^>]*href="https:\/\/github\.com\/sponsors\/erikwebb"[^>]*>/gi),
  ];
  assert.ok(sponsorLinks.length >= 3, "Expected GitHub Sponsors links in header, export card, and footer.");
  for (const [tag] of sponsorLinks) {
    assert.match(tag, /target="_blank"/i, `Sponsor link missing target="_blank": ${tag}`);
    assert.match(tag, /rel="noopener noreferrer"/i, `Sponsor link must use rel="noopener noreferrer": ${tag}`);
  }
});

test("alias strategy tooltip and Domain/Masked docs are wired cleanly", () => {
  assert.ok(html.includes('class="help-popover"'), "Missing interactive alias strategy tooltip popover");
  assert.ok(html.includes('class="alias-options-box"'), "Missing Domain/Masked alias options box");
  for (const url of [
    "https://developers.cloudflare.com/email-routing/",
    "https://duckduckgo.com/email/",
    "https://support.apple.com/en-us/105078",
    "https://simplelogin.io/",
    "https://www.fastmail.com/features/masked-email/",
    "https://proton.me/pass",
    "https://1password.com/",
  ]) {
    assert.ok(html.includes(url), `Missing alias provider URL: ${url}`);
  }
});

test("identity inputs have no pre-filled dummy values", () => {
  assert.equal(html.includes('value="Alex Rivera"'), false);
  assert.equal(html.includes('value="alex@example.com"'), false);
  assert.equal(html.includes('placeholder="Alex Rivera"'), false, "Placeholder Alex Rivera is not allowed");
  assert.equal(html.includes('placeholder="Richmond"'), false, "Placeholder Richmond is not allowed");
  assert.equal(html.includes('placeholder="Richmond, VA 23219"'), false, "Placeholder Richmond, VA 23219 is not allowed");
  assert.equal(js.includes('full_name: "Alex Rivera"'), false);
  assert.equal(js.includes('email: "alex@example.com"'), false);
});

test("synthetic sample fixtures are non-empty and valid", () => {
  const fixturesDir = path.join(ROOT, "fixtures");
  const csvText = fs.readFileSync(path.join(fixturesDir, "sample_ca_cppa.csv"), "utf8").trim();
  const csvLines = csvText.split(/\r?\n/);
  assert.ok(csvLines.length >= 2, "sample_ca_cppa.csv must contain a header and at least one row.");

  for (const name of ["sample_optery.json", "sample_markramm.json"]) {
    const parsed = JSON.parse(fs.readFileSync(path.join(fixturesDir, name), "utf8"));
    assert.ok(Array.isArray(parsed) || (parsed && typeof parsed === "object"));
  }
});

test("companion MV3 extension manifest, icons, and scripts are valid", () => {
  const extDir = path.join(ROOT, "extension");
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(Array.isArray(manifest.permissions) && manifest.permissions.includes("activeTab"));
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.ok(Array.isArray(manifest.host_permissions));
  for (const hp of manifest.host_permissions) {
    assert.equal(hp.includes("<all_urls>"), false, "Extension must not request <all_urls> host permission");
  }
  for (const rel of [
    "background.js",
    "content-bridge.js",
    "sidepanel.html",
    "sidepanel.css",
    "sidepanel.js",
    "icons/icon16.png",
    "icons/icon48.png",
    "icons/icon128.png",
  ]) {
    assert.ok(fs.existsSync(path.join(extDir, rel)), `Missing extension file: ${rel}`);
  }
  for (const jsRel of ["background.js", "content-bridge.js", "sidepanel.js"]) {
    execFileSync(process.execPath, ["--check", path.join(extDir, jsRel)], { stdio: "pipe" });
  }
});
