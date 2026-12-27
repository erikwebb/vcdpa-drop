# vcdpa-drop Companion (MV3 Prototype)

Unpacked Chrome / Brave / Edge Manifest V3 extension that pairs with `vcdpa-drop` using **automatic local sync** — zero servers, zero logins, and `activeTab`-only access on external broker websites.

## Sideload in Brave / Chrome
1. Open `brave://extensions` (or `chrome://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this `extension/` folder.
4. Open `https://www.erikwebb.net/vcdpa-drop/` (or your local preview) — your brokers, profile, exposure tags, and tracked requests mirror automatically into the extension Side Panel.

## Privacy & Permissions
- `content-bridge.js` runs **only** on `erikwebb.net/vcdpa-drop/*`, `127.0.0.1/*`, and `localhost/*`.
- External broker pages use **`activeTab`** only (never `<all_urls>`): scripts run only when you click **Fill Visible Fields** or **Save Profile URL** on the active tab.
- CAPTCHAs and final **Submit** buttons remain 100% human-driven.
