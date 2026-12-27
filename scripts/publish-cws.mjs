#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST_DIR = path.join(ROOT, "dist");

function base64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(JSON.stringify(input), "utf8");
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function findStoreZip() {
  const zipArgIdx = process.argv.indexOf("--zip");
  if (zipArgIdx !== -1 && process.argv[zipArgIdx + 1]) {
    return path.resolve(process.argv[zipArgIdx + 1]);
  }
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error(`dist directory not found at ${DIST_DIR}`);
  }
  const matches = fs
    .readdirSync(DIST_DIR)
    .filter((name) => /^vcdpa-drop-companion-v.*-store\.zip$/.test(name))
    .sort();
  if (matches.length === 0) {
    throw new Error(`No *-store.zip package found in ${DIST_DIR}`);
  }
  return path.join(DIST_DIR, matches[matches.length - 1]);
}

async function getAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url({ alg: "RS256", typ: "JWT" });
  const payload = base64Url({
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/chromewebstore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  });
  const unsigned = `${header}.${payload}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const signature = base64Url(signer.sign(serviceAccount.private_key));
  const assertion = `${unsigned}.${signature}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`OAuth token exchange failed (${res.status}): ${data.error || "unknown_error"}`);
  }
  return data.access_token;
}

async function main() {
  const publisherId = (process.env.CWS_PUBLISHER_ID || "").trim();
  const extensionId = (process.env.CWS_EXTENSION_ID || "").trim();
  const rawKey = (process.env.CWS_SERVICE_ACCOUNT_KEY || "").trim();
  if (!publisherId || !extensionId || !rawKey) {
    throw new Error("Missing CWS_PUBLISHER_ID, CWS_EXTENSION_ID, or CWS_SERVICE_ACCOUNT_KEY environment variables.");
  }

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(rawKey);
  } catch {
    throw new Error("CWS_SERVICE_ACCOUNT_KEY must be valid Service Account JSON.");
  }
  if (!serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error("CWS_SERVICE_ACCOUNT_KEY JSON must include client_email and private_key.");
  }

  const zipPath = findStoreZip();
  const zipBytes = fs.readFileSync(zipPath);
  console.log(`Uploading ${path.basename(zipPath)} (${(zipBytes.length / 1024).toFixed(1)} KB) to Chrome Web Store...`);

  const accessToken = await getAccessToken(serviceAccount);
  const commonHeaders = {
    Authorization: `Bearer ${accessToken}`,
  };
  const itemName = `publishers/${publisherId}/items/${extensionId}`;

  const uploadRes = await fetch(`https://chromewebstore.googleapis.com/upload/v2/${itemName}:upload`, {
    method: "POST",
    headers: {
      ...commonHeaders,
      "Content-Type": "application/zip",
    },
    body: zipBytes,
  });
  const uploadJson = await uploadRes.json();
  if (!uploadRes.ok || uploadJson.uploadState === "FAILED" || uploadJson.uploadState === "FAILURE") {
    throw new Error(`Chrome Web Store upload failed (${uploadRes.status}): ${JSON.stringify(uploadJson)}`);
  }
  console.log(`Upload state: ${uploadJson.uploadState} (crxVersion: ${uploadJson.crxVersion || "pending"})`);

  const publishRes = await fetch(
    `https://chromewebstore.googleapis.com/v2/${itemName}:publish`,
    {
      method: "POST",
      headers: commonHeaders,
    }
  );
  const publishJson = await publishRes.json();
  if (!publishRes.ok) {
    throw new Error(`Chrome Web Store publish failed (${publishRes.status}): ${JSON.stringify(publishJson)}`);
  }
  console.log(`Publish state: ${publishJson.state || JSON.stringify(publishJson)}`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
