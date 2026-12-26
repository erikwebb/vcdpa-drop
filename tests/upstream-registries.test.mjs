import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

const UPSTREAM_SOURCES = [
  {
    name: "markramm Data Broker Registry (JSON)",
    filename: "brokers.json",
    mimeType: "application/json",
    url: "https://raw.githubusercontent.com/markramm/data-broker-registry/main/data/brokers.json",
    minBrokers: 100,
  },
  {
    name: "CA CPPA Data Broker Registry (CSV)",
    filename: "registry.csv",
    mimeType: "text/csv",
    url: "https://cppa.ca.gov/data_broker_registry/registry.csv",
    minBrokers: 200,
  },
  {
    name: "Optery Data Brokers Directory (JSON)",
    filename: "data-brokers.json",
    mimeType: "application/json",
    url: "https://raw.githubusercontent.com/optery/optery-data-brokers-directory/master/data/data-brokers.json",
    minBrokers: 200,
  },
];

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      const relPath = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
      const filePath = path.resolve(ROOT, relPath);
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function prepareFreshPage(browser, baseUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("pageerror", (err) => consoleErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  await page.goto(baseUrl);
  await page.evaluate(() => {
    localStorage.clear();
    // Prevent the first-visit auto-tour overlay from intercepting clicks during import checks.
    localStorage.setItem("vcdpa_drop_tour_seen_v1", "1");
  });
  await page.reload();
  return { context, page, consoleErrors };
}

test("real upstream data broker registries import cleanly in headless browser", async (t) => {
  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.CI ? undefined : "chrome",
  });

  try {
    const downloaded = [];
    for (const src of UPSTREAM_SOURCES) {
      await t.test(`fetch & import ${src.name}`, async () => {
        const resp = await fetch(src.url, { signal: AbortSignal.timeout(30_000) });
        assert.equal(resp.ok, true, `Failed to fetch ${src.url}: HTTP ${resp.status}`);
        const buf = Buffer.from(await resp.arrayBuffer());
        assert.ok(buf.length > 1000, `Downloaded file from ${src.url} is unexpectedly small`);
        downloaded.push({ ...src, buf });

        const { context, page, consoleErrors } = await prepareFreshPage(browser, baseUrl);

        await page.setInputFiles("#hero-file-input", {
          name: src.filename,
          mimeType: src.mimeType,
          buffer: buf,
        });

        await page.waitForSelector("#generator-workspace:not(.hidden)", { timeout: 15_000 });
        const countText = await page.locator("#broker-total-count").textContent();
        const match = (countText || "").match(/\((\d+)\)/);
        const count = match ? Number(match[1]) : 0;
        assert.ok(count >= src.minBrokers, `Expected >= ${src.minBrokers} brokers from ${src.name}, got ${count}`);

        const previewText = await page.locator("#live-preview-output").textContent();
        assert.ok(previewText && previewText.includes("Va. Code"), "Live preview did not render VCDPA notice");
        assert.deepEqual(consoleErrors, [], `Unexpected console errors importing ${src.name}`);

        await context.close();
      });
    }

    await t.test("additive merge of all three real upstream registries", async () => {
      const { context, page, consoleErrors } = await prepareFreshPage(browser, baseUrl);

      await page.setInputFiles("#hero-file-input", {
        name: downloaded[0].filename,
        mimeType: downloaded[0].mimeType,
        buffer: downloaded[0].buf,
      });
      await page.waitForSelector("#generator-workspace:not(.hidden)", { timeout: 15_000 });
      await page.waitForFunction(() => document.querySelector("#tour-layer")?.classList.contains("hidden"));

      await page.locator("#import-details summary").click();
      for (let i = 1; i < downloaded.length; i++) {
        await page.setInputFiles("#registry-file-input", {
          name: downloaded[i].filename,
          mimeType: downloaded[i].mimeType,
          buffer: downloaded[i].buf,
        });
        await page.waitForFunction(
          (filename) => (document.querySelector("#import-status-box")?.textContent || "").includes(filename),
          downloaded[i].filename,
          { timeout: 15_000 }
        );
      }

      const countText = await page.locator("#broker-total-count").textContent();
      const match = (countText || "").match(/\((\d+)\)/);
      const mergedCount = match ? Number(match[1]) : 0;
      assert.ok(mergedCount >= 400, `Expected >= 400 merged unique brokers, got ${mergedCount}`);
      assert.deepEqual(consoleErrors, [], "Unexpected console errors during additive merge");
      await context.close();
    });
  } finally {
    await browser.close();
    server.close();
  }
});
