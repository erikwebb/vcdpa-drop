import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT_DIR = path.join(ROOT, "extension");
const DIST_DIR = path.join(ROOT, "dist");
const isStore = process.argv.includes("--store");

const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));
if (manifest.manifest_version !== 3 || !/^\d+(\.\d+){0,3}$/.test(String(manifest.version || ""))) {
  throw new Error("Invalid extension/manifest.json: expected manifest_version 3 and numeric version (e.g. 0.1.1).");
}
if (!manifest.description || manifest.description.length > 132) {
  throw new Error(
    `Invalid extension/manifest.json: description must be 1–132 characters (got ${manifest.description?.length ?? 0}).`
  );
}

for (const jsRel of ["background.js", "content-bridge.js", "sidepanel.js"]) {
  execFileSync(process.execPath, ["--check", path.join(EXT_DIR, jsRel)], { stdio: "pipe" });
}

let shortHash = (process.env.GITHUB_SHA || "").slice(0, 7);
if (!shortHash) {
  try {
    shortHash = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    shortHash = "local";
  }
}

fs.mkdirSync(DIST_DIR, { recursive: true });
const zipName = `vcdpa-drop-companion-v${manifest.version}-${shortHash}${isStore ? "-store" : ""}.zip`;
const zipPath = path.join(DIST_DIR, zipName);
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

const tempStage = fs.mkdtempSync(path.join(os.tmpdir(), "vcdpa-ext-stage-"));

try {
  fs.cpSync(EXT_DIR, tempStage, { recursive: true });

  const builtManifest = structuredClone(manifest);
  builtManifest.version_name = `${manifest.version} (${shortHash})`;

  if (isStore) {
    const isLocalOrigin = (p) => /^https?:\/\/(127\.0\.0\.1|localhost)\b/i.test(p);
    if (Array.isArray(builtManifest.host_permissions)) {
      builtManifest.host_permissions = builtManifest.host_permissions.filter((p) => !isLocalOrigin(p));
    }
    if (Array.isArray(builtManifest.content_scripts)) {
      builtManifest.content_scripts = builtManifest.content_scripts.map((cs) => ({
        ...cs,
        matches: Array.isArray(cs.matches) ? cs.matches.filter((m) => !isLocalOrigin(m)) : cs.matches,
      }));
    }
  }

  fs.writeFileSync(path.join(tempStage, "manifest.json"), `${JSON.stringify(builtManifest, null, 2)}\n`);

  execFileSync("zip", ["-rq", zipPath, ".", "-x", "*.DS_Store", "docs/*", "*.md"], {
    cwd: tempStage,
    stdio: "inherit",
  });
} finally {
  fs.rmSync(tempStage, { recursive: true, force: true });
}

const sizeKb = (fs.statSync(zipPath).size / 1024).toFixed(1);
console.log(`Built ${path.relative(ROOT, zipPath)} (${sizeKb} KB)${isStore ? " [store manifest]" : ""}`);
