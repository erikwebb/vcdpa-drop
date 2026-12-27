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
if (manifest.manifest_version !== 3 || !manifest.version) {
  throw new Error("Invalid extension/manifest.json: expected manifest_version 3 and version.");
}
if (!manifest.description || manifest.description.length > 132) {
  throw new Error(
    `Invalid extension/manifest.json: description must be 1–132 characters (got ${manifest.description?.length ?? 0}).`
  );
}

for (const jsRel of ["background.js", "content-bridge.js", "sidepanel.js"]) {
  execFileSync(process.execPath, ["--check", path.join(EXT_DIR, jsRel)], { stdio: "pipe" });
}

fs.mkdirSync(DIST_DIR, { recursive: true });
const zipName = `vcdpa-drop-companion-v${manifest.version}${isStore ? "-store" : ""}.zip`;
const zipPath = path.join(DIST_DIR, zipName);
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

let sourceDir = EXT_DIR;
let tempStage = "";

try {
  if (isStore) {
    tempStage = fs.mkdtempSync(path.join(os.tmpdir(), "vcdpa-ext-store-"));
    fs.cpSync(EXT_DIR, tempStage, { recursive: true });

    const isLocalOrigin = (p) => /^https?:\/\/(127\.0\.0\.1|localhost)\b/i.test(p);
    const storeManifest = structuredClone(manifest);
    if (Array.isArray(storeManifest.host_permissions)) {
      storeManifest.host_permissions = storeManifest.host_permissions.filter((p) => !isLocalOrigin(p));
    }
    if (Array.isArray(storeManifest.content_scripts)) {
      storeManifest.content_scripts = storeManifest.content_scripts.map((cs) => ({
        ...cs,
        matches: Array.isArray(cs.matches) ? cs.matches.filter((m) => !isLocalOrigin(m)) : cs.matches,
      }));
    }
    fs.writeFileSync(path.join(tempStage, "manifest.json"), `${JSON.stringify(storeManifest, null, 2)}\n`);
    sourceDir = tempStage;
  }

  execFileSync("zip", ["-rq", zipPath, ".", "-x", "*.DS_Store", "docs/*", "*.md"], {
    cwd: sourceDir,
    stdio: "inherit",
  });
} finally {
  if (tempStage) fs.rmSync(tempStage, { recursive: true, force: true });
}

const sizeKb = (fs.statSync(zipPath).size / 1024).toFixed(1);
console.log(`Built ${path.relative(ROOT, zipPath)} (${sizeKb} KB)${isStore ? " [store manifest]" : ""}`);
