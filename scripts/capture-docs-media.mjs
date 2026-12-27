#!/usr/bin/env node
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DOCS_DIR = path.join(ROOT, "docs");
const GIF_OUT = path.join(DOCS_DIR, "walkthrough.gif");
const GENERATOR_PNG = path.join(DOCS_DIR, "screenshot-generator.png");
const TRACKER_PNG = path.join(DOCS_DIR, "screenshot-tracker.png");

const mp4FlagIdx = process.argv.indexOf("--mp4");
const MP4_OUT = mp4FlagIdx !== -1 ? process.argv[mp4FlagIdx + 1] : null;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = decodeURIComponent((req.url || "/").split("?")[0]);
      const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, "");
      let filePath = path.join(rootDir, safePath === "/" ? "index.html" : safePath);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, "index.html");
      }
      if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}/` });
    });
  });
}

function findFfmpeg() {
  for (const candidate of ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"]) {
    try {
      execFileSync(candidate, ["-version"], { stdio: "ignore" });
      return candidate;
    } catch {
      // try next candidate
    }
  }
  throw new Error("ffmpeg not found. Install ffmpeg (e.g. `brew install ffmpeg`) to generate walkthrough media.");
}

async function injectOverlay(page) {
  await page.evaluate(() => {
    if (document.getElementById("demo-caption-bar")) return;
    const style = document.createElement("style");
    style.id = "demo-caption-style";
    style.textContent = `
      #demo-caption-bar {
        position: fixed;
        bottom: 18px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 99999;
        background: rgba(15, 23, 42, 0.94);
        color: #f8fafc;
        padding: 10px 20px;
        border-radius: 999px;
        font: 600 14px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        box-shadow: 0 10px 28px rgba(15, 23, 42, 0.36);
        border: 1px solid rgba(148, 163, 184, 0.4);
        max-width: 880px;
        text-align: center;
        pointer-events: none;
      }
      .demo-ring {
        outline: 3px solid #2563eb !important;
        outline-offset: 3px !important;
        box-shadow: 0 0 0 6px rgba(37, 99, 235, 0.2) !important;
      }
    `;
    document.head.appendChild(style);
    const bar = document.createElement("div");
    bar.id = "demo-caption-bar";
    document.body.appendChild(bar);
  });
}

async function setOverlayVisibility(page, visible) {
  await page.evaluate((show) => {
    const bar = document.getElementById("demo-caption-bar");
    if (bar) bar.style.display = show ? "block" : "none";
    if (!show) {
      document.querySelectorAll(".demo-ring").forEach((el) => el.classList.remove("demo-ring"));
    }
  }, visible);
}

const ffmpeg = findFfmpeg();
const { server, baseUrl } = await startStaticServer(ROOT);
const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), "vcdpa-media-"));
const browser = await chromium.launch({ channel: "chrome", headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const frames = [];
  let idx = 0;

  async function snap(text, selector = null, durationSec = 2.2) {
    await setOverlayVisibility(page, true);
    await page.evaluate(({ caption, targetSelector }) => {
      const bar = document.getElementById("demo-caption-bar");
      if (bar) bar.textContent = caption;
      document.querySelectorAll(".demo-ring").forEach((el) => el.classList.remove("demo-ring"));
      if (targetSelector) {
        const target = document.querySelector(targetSelector);
        if (target) {
          target.classList.add("demo-ring");
          target.scrollIntoView({ behavior: "instant", block: "center" });
        }
      } else {
        window.scrollTo(0, 0);
      }
    }, { caption: text, targetSelector: selector });
    await page.waitForTimeout(250);
    const file = path.join(frameDir, `frame_${String(++idx).padStart(2, "0")}.png`);
    await page.screenshot({ path: file, type: "png" });
    frames.push({ file, durationSec });
  }

  await page.goto(baseUrl);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.click("#tour-skip-btn");
  await page.click("#dismiss-hb638-banner-btn");
  const cwsDismissBtn = page.locator("#dismiss-cws-banner-btn");
  if (await cwsDismissBtn.isVisible()) await cwsDismissBtn.click();
  await injectOverlay(page);

  // 1. Data & Imports (empty state)
  await snap("1. Data & Imports — Drop a CA CPPA CSV, Optery JSON, or try 6 demo brokers (100% local)", "#hero-load-demo-btn", 2.4);
  await page.click("#hero-load-demo-btn");
  await page.waitForTimeout(300);

  // 2. Step 1: Confirmed Triage & Strict Mode
  await page.selectOption("#broker-select", "demo-bg-example");
  await snap("2. Tag Confirmed exposures & exposed fields (Strict Mode hides unconfirmed PII)", "#triage-status-group", 2.2);
  await page.click('#triage-status-group button[data-triage="confirmed"]');
  await page.click('#exposed-field-tags button[data-field="phone"]');

  // 3. Sender Strategy with live popover opened
  await page.locator('summary:has-text("Which should I pick?")').click();
  await snap("3. Anti-disclosure Sender Strategy (+alias, Domain, Masked) with live guide", "#alias-mode-group", 2.6);
  await page.locator('summary:has-text("Which should I pick?")').click();

  // 4. Identity & Step 3 Web Portal Helper + clean Generator screenshot
  await page.fill("#profile-name", "Jordan Taylor");
  await page.fill("#profile-email", "jordan@example.net");
  await page.fill("#profile-city", "Richmond");
  await page.locator("details.accordion:has(#profile-phone) > summary").click();
  await page.fill("#profile-phone", "804-555-0148");

  await setOverlayVisibility(page, false);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  await page.screenshot({ path: GENERATOR_PNG, type: "png" });

  await snap("4. Web Portal Helper — One-click Quick-Copy chips & Save & Mark Sent (45d clock)", "#portal-workflow-panel", 2.5);
  await page.click("#portal-mark-sent-btn");

  // 5. Tracked Requests (clean Tracker screenshot + annotated walkthrough frame)
  await page.click('.mode-tab[data-view="tracker"]');
  await setOverlayVisibility(page, false);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  await page.screenshot({ path: TRACKER_PNG, type: "png" });

  await snap("5. Tracked Requests — Removal Funnel, 45/60-day deadlines & sortable columns", ".tracker-toolbar", 2.6);

  // 6. Broker Directory
  await page.click('.mode-tab[data-view="directory"]');
  await snap("6. Broker Directory — Research categories, source registries & shared opt-out families", "#view-directory .tracker-toolbar", 2.5);

  const concatLines = [];
  for (const f of frames) {
    concatLines.push(`file '${f.file}'`);
    concatLines.push(`duration ${f.durationSec}`);
  }
  concatLines.push(`file '${frames[frames.length - 1].file}'`);
  const concatFile = path.join(frameDir, "concat.txt");
  fs.writeFileSync(concatFile, concatLines.join("\n"));

  const palette = path.join(frameDir, "palette.png");
  execFileSync(ffmpeg, [
    "-y", "-f", "concat", "-safe", "0", "-i", concatFile,
    "-vf", "fps=4,scale=960:-1:flags=lanczos,palettegen=stats_mode=diff",
    palette,
  ], { stdio: "inherit" });
  execFileSync(ffmpeg, [
    "-y", "-f", "concat", "-safe", "0", "-i", concatFile, "-i", palette,
    "-lavfi", "fps=4,scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3",
    GIF_OUT,
  ], { stdio: "inherit" });

  if (MP4_OUT) {
    execFileSync(ffmpeg, [
      "-y", "-f", "concat", "-safe", "0", "-i", concatFile,
      "-vf", "fps=10,scale=1280:800", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
      MP4_OUT,
    ], { stdio: "inherit" });
    console.log("MP4:", MP4_OUT, (fs.statSync(MP4_OUT).size / 1024).toFixed(1), "KB");
  }

  console.log("PNG:", GENERATOR_PNG, (fs.statSync(GENERATOR_PNG).size / 1024).toFixed(1), "KB");
  console.log("PNG:", TRACKER_PNG, (fs.statSync(TRACKER_PNG).size / 1024).toFixed(1), "KB");
  console.log("GIF:", GIF_OUT, (fs.statSync(GIF_OUT).size / 1024).toFixed(1), "KB");
} finally {
  await browser.close();
  server.close();
  fs.rmSync(frameDir, { recursive: true, force: true });
}
