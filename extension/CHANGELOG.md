# Changelog — Virginia VCDPA Deletion & Opt-Out Companion

All notable changes to the Manifest V3 companion extension (`extension/`) are documented in this file.

## v0.1.9
- Standardized the extension display name to **Virginia VCDPA Deletion & Opt-Out Companion** across the side panel, manifest action title, and documentation.
- Added extension presence signaling (`data-vcdpa-drop-extension="1"`) in `content-bridge.js` so the web app hides its Chrome extension recommendation banner when installed.
- Added `alarms` permission, daily `chrome.alarms` deadline & 90-day re-check monitoring, live toolbar icon badge counts, and a **Needs Attention** filter chip in the side panel.

## v0.1.8
- Enabled automated Chrome Web Store publishing on `main` extension releases (`publish-chrome-web-store`).

## v0.1.7
- Added an **Open vcdpa-drop Web App ↗** CTA button to the empty state (`#empty-state`) that focuses an existing `vcdpa-drop` tab or opens `https://www.erikwebb.net/vcdpa-drop/`.
- Added E2E test coverage for `#open-webapp-btn`.

## v0.1.6
- Added 4-signal sibling matching with **High** / **Medium** confidence ratings (covering PeopleConnect, BeenVerified, InfoTracer, National Data Analytics / SpyFly, Whitepages, LexisNexis, Acxiom, identical `privacy_email`, identical `mailing_address`, and distinctive opt-out paths).

## v0.1.5
- Added shared opt-out family detection and **Also mark/update sibling(s)** cascade for **Save & Mark Sent (45d)** and **Update Status**.

## v0.1.4
- Prioritized **Confirmed** and untracked brokers in active-tab matching so duplicate entries don't switch away from the **Confirmed** filter.

## v0.1.3
- Kept the side panel open across tab switches and back while retaining the **Hide** button.

## v0.1.2
- Added a **Hide** button to the side panel header, navigated **Open Opt-Out Portal** in the current tab, and added **Undo** / **Reset** status actions.

## v0.1.1
- Fixed toolbar icon click to reliably open the side panel using `openPanelOnActionClick: true`.
- Updated manifest `name` to **Virginia VCDPA Deletion & Opt-Out Companion** and `short_name` to **vcdpa-drop**.

## v0.1.0
- Initial Manifest V3 release: automatic `localStorage` ↔ `chrome.storage.local` sync, per-tab side panel, Strict Quick-Copy, VCDPA notice preview/copy, on-demand `Fill Visible Fields`, `Save Profile URL`, `Detect #`, 45-day status tracking, and `Next Broker →`.
