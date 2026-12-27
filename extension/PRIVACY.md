# Privacy Policy — Virginia VCDPA Deletion & Opt-Out Companion

**Virginia VCDPA Deletion & Opt-Out Companion** collects, transmits, sells, and stores **zero personal data** on any external server.

## How Data Is Handled
- **100% Local Storage:** All broker directories, consumer profile fields, exposure triage tags, and tracked request logs stay strictly inside your browser's `localStorage` (on `erikwebb.net/vcdpa-drop`) and `chrome.storage.local` (in the extension).
- **Zero Analytics or Telemetry:** The extension contains no analytics SDKs, crash reporters, ad trackers, or remote code.
- **Scoped Permissions:**
  - `host_permissions` (`https://www.erikwebb.net/vcdpa-drop/*`) is used solely to synchronize your local `vcdpa-drop` workspace with the extension Side Panel.
  - `optional_host_permissions` (`https://*/*`, `http://*/*`) is requested **only on demand** for a specific broker origin when you click **Fill Visible Fields** or **Detect #** on an opt-out portal.
  - `tabs` and `activeTab` are used strictly to match the current tab URL against your local broker list and open the next broker's portal when you click **Next Broker →**.

## Contact
Questions or issues: https://github.com/erikwebb/vcdpa-drop/issues
