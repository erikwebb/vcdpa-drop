# Virginia VCDPA Deletion & Opt-Out Companion (Manifest V3 Extension)

Optional Chrome / Brave / Edge Manifest V3 companion extension for [`vcdpa-drop`](../README.md). Runs **100% locally** with zero servers, zero logins, and automatic bidirectional sync with your browser’s `vcdpa-drop` workspace.

**[Install from the Chrome Web Store →](https://chromewebstore.google.com/detail/vcdpa-drop-companion/fbcoehpanfdfhalkpiopkobnmnpkibgp)**

## Screenshots

| Portal Autofill & Quick-Copy | Automatic Local Sync | 45-Day Status Tracking |
| --- | --- | --- |
| ![Portal Autofill & Quick-Copy](./docs/01-portal-autofill-sidepanel.jpg) | ![Automatic Local Sync](./docs/02-auto-sync-app-and-panel.jpg) | ![45-Day Status Tracking](./docs/03-status-tracking-and-next-broker.jpg) |

## Features
- **Automatic Zero-Network Sync:** `content-bridge.js` mirrors `vcdpa_drop_*_v1` between `localStorage` and `chrome.storage.local` on load, edits, and resets—including queueing offline updates when no `vcdpa-drop` tab is open.
- **Per-Tab Side Panel:** Opens only on the tab where you click the toolbar icon (stays hidden on unrelated tabs).
- **Broker Filter, Search & Smart Matching:** Defaults to **Confirmed** brokers, searches by name/domain, detects shared multi-tenant portal hosts (`submit-irm.trustarc.com`, `privacyportal.onetrust.com`, etc.), and flags low-confidence guesses with a warning.
- **Strict Quick-Copy & Notice Preview:** One-click copy chips (respecting strict exposure-matched fields), plus **Copy Subject**, **Copy Body**, and collapsible VCDPA request preview.
- **On-Demand Form Autofill & Capture:** **Fill Visible Fields** (handles React/Vue inputs, `<label>` matching, split First/Last name, `<select>` states, and embedded portal iframes), **Save Profile URL**, and **Detect #** for confirmation references.
- **Status Tracking, Sibling Cascade & Queue Navigation:** **Save & Mark Sent (45d)**, **Undo / Reset** status actions, allowed VCDPA transitions (including **fulfilled (data deleted)** vs. **suppressed (hidden / opted out)**), automatic **Also mark/update sibling(s)** cascade for shared opt-out families (PeopleConnect, BeenVerified, InfoTracer, Whitepages, etc.), and **Next Broker →** (navigates straight to the next broker’s opt-out portal).

## Sideload Unpacked (Brave / Chrome / Edge)
1. Open `brave://extensions` (or `chrome://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this `extension/` folder.
4. Open `https://www.erikwebb.net/vcdpa-drop/` (or `http://127.0.0.1:8080`) once—your brokers, profile, triage tags, and tracked requests sync automatically.

## Building & Testing
From the repository root:

```bash
# Build local dev zip (dist/vcdpa-drop-companion-v0.1.0.zip)
npm run build:ext

# Build Chrome Web Store zip (strips localhost / 127.0.0.1 host permissions)
npm run build:ext:store

# Run MV3 extension Playwright E2E tests
npm run test:ext
```

## Privacy & Permissions
- `content-bridge.js` runs **only** on `https://www.erikwebb.net/vcdpa-drop/*` (plus `127.0.0.1` / `localhost` in dev builds).
- External broker portals use **`activeTab`** and per-domain **`optional_host_permissions`** prompted *only* when you click **Fill Visible Fields** or **Detect #** (never `<all_urls>`).
- CAPTCHAs and final **Submit** buttons remain 100% human-driven.
- Full policy: [PRIVACY.md](./PRIVACY.md) • Release notes: [CHANGELOG.md](./CHANGELOG.md).
