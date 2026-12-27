# vcdpa-drop

[![Tests](https://github.com/erikwebb/vcdpa-drop/actions/workflows/test.yml/badge.svg)](https://github.com/erikwebb/vcdpa-drop/actions/workflows/test.yml)
[![Nightly Upstream](https://github.com/erikwebb/vcdpa-drop/actions/workflows/nightly-upstream.yml/badge.svg)](https://github.com/erikwebb/vcdpa-drop/actions/workflows/nightly-upstream.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Live App](https://img.shields.io/badge/Live_App-erikwebb.net%2Fvcdpa--drop-2563eb.svg)](https://www.erikwebb.net/vcdpa-drop/)
[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Companion_Extension-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/vcdpa-drop-companion/fbcoehpanfdfhalkpiopkobnmnpkibgp)

**A 100% client-side web application for Virginia Consumer Data Protection Act (VCDPA) deletion, opt-out, appeal, and Virginia Attorney General complaint packet workflows.**

Zero accounts. Zero servers. Zero outbound network requests — cryptographically enforced by a strict **Content Security Policy (`default-src 'none'; connect-src 'none'`)**.

**[Try the live app → www.erikwebb.net/vcdpa-drop](https://www.erikwebb.net/vcdpa-drop/)**

> **Disclaimer:** `vcdpa-drop` is an open-source technical workflow tool, not legal advice. Always verify generated notices and complaint packets before submitting.

> [!NOTE]
> **📣 Tired of emailing & submitting portals one by one?** Virginia’s **HB 638** (continued to the 2027 General Assembly session) would create a state data broker registry. **[Track HB 638](https://lis.virginia.gov/bill-details/20261/HB638)** on Virginia LIS and **[find your Delegate or Senator](https://whosmy.vga.virginia.gov/)** to ask them to support a California-style DROP portal.

## Screenshots

**Animated Walkthrough** *(Data & Imports → Confirmed Triage → Sender Strategy → Web Portal Helper → Removal Funnel Tracker → Broker Directory)*:

![vcdpa-drop Walkthrough](./docs/walkthrough.gif)

**Live 1 → 2 → 3 VCDPA Request Generator** *(broker triage, per-broker alias preview, portal quick-copy, and statutory notice)*:

![vcdpa-drop Live Request Generator](./docs/screenshot-generator.png)

**Local Request Tracker** *(45/60-day statutory deadlines, bulk status transitions, Mail Merge CSV, and JSON backups stored only in `localStorage`)*:

![vcdpa-drop Local Request Tracker](./docs/screenshot-tracker.png)

---

## Why `vcdpa-drop` Exists

California’s **[Delete Request and Opt-out Platform (DROP)](https://privacy.ca.gov/drop/)** (launched January 2026 under SB 362) gives residents a single portal to tell registered data brokers to delete their data — which is where the `vcdpa-drop` name comes from.

Virginia’s **VCDPA** (`Va. Code § 59.1-575 et seq.`, effective January 1, 2023) grants Virginia residents enforceable rights to **delete**, **opt out**, **access**, **correct**, and **appeal**—**but Virginia does not yet have a state-run DROP portal or data broker registry** (HB 638 was continued to the 2027 General Assembly session).

Three Virginia-specific realities shape this app:

1. **No statutory authorized-agent mandate:** Unlike CA, VCDPA (`§ 59.1-577`) does not require controllers to honor third-party authorized agents. Dispatch is **consumer-originated** (`mailto:`, `.eml` download, copy to clipboard, or broker portal links).
2. **Third-party suppression alternative (`§ 59.1-577(A)(3)`):** For data obtained from third-party sources, controllers may satisfy deletion by retaining a minimal suppression record and opting you out of all other processing. Every generated notice cites this pathway.
3. **45 / 60-day deadlines & exclusive AG enforcement (`§ 59.1-577(B)–(C)`, `§ 59.1-584`):** Initial responses are due in **45 days** (one **45-day** extension with notice). Denials can be **appealed** (response due in **60 days**). Unresolved violations go to the **Virginia Attorney General** (30-day cure period; up to $7,500 per violation).

---

## Direct Consumer Requests vs. Automated Removal Services

A frequent question is: *Why not just subscribe to an automated removal service like EasyOptOuts, DeleteMe, or Incogni?*

While automated services can be convenient for background scrubbing of low-tier web forms, data brokers have established well-documented playbooks to stall or reject commercial third parties:

| Feature / Dimension | `vcdpa-drop` (This Tool) | Automated Removal Services (e.g. EasyOptOuts, DeleteMe, Incogni) |
| :--- | :--- | :--- |
| **Legal Relationship** | **Direct Consumer Request** (`Va. Code § 59.1-577`). Sent directly from your email/domain to the broker. | **Third-Party "Authorized Agent"**. Sent by an automated commercial intermediary. |
| **Broker Response & Loophole Resistance** | **Zero legal loopholes.** Brokers cannot demand a notarized Power of Attorney or claim third-party agent fraud. | **Frequent stalls & rejections.** Brokers routinely reject bot emails or demand the consumer email them directly. |
| **Data Custody & PII** | **Zero Data Transfer.** 100% client-side (`localStorage`). Your name, emails, and address never touch an external server. | **High Custody.** You hand over your full name, past addresses, DOB, and phone numbers to a centralized cloud database. |
| **Cost** | **100% Free & Open Source (MIT)**. | Paid subscription ($20/yr to $130+/yr). |
| **Enforcement & Escalation** | Enforces the 45-day statutory window and compiles formal **Virginia AG Complaint Dossiers** (`§ 59.1-584`). | Limited to re-running automated scripts or notifying you that manual consumer action is required. |

### The "Authorized Agent" Loophole
Under privacy statutes like the VCDPA and CCPA, businesses may require third-party agents to provide notarized proof of authorization or require consumers to verify their identity directly with the broker. Stubborn data brokers exploit this loophole by sending canned rejections to automated services. 

Because `vcdpa-drop` outputs **consumer-originated requests directly from your own email or custom alias**, data brokers have no legal excuse to ignore you, and the Virginia Attorney General's 45-day statutory enforcement clock starts immediately upon delivery.

---

## Features

- **100% Client-Side Privacy:** Runs entirely inside your browser using vanilla HTML, CSS, JavaScript, and `localStorage`. Zero CDNs, zero build step, zero telemetry.
- **Guided 1 → 2 → 3 Live Request Generator:**
  - **Step 1 — Import & Select Brokers:** Starts clean with zero dummy data and auto-opens the drag-and-drop / paste importer for **markramm multi-state JSON (CA + VT)**, **CA CPPA CSV**, generic state registry CSV exports (Texas, Vermont, etc.), Optery JSON, or exposure reports from [**Kanary**](https://www.kanary.com/) or [**Optery**](https://www.optery.com/) (with an interactive **Preview LLM Prompt** popover helper and an opt-in **Try with synthetic demo brokers** button). Supports exposure triage (`Confirmed` / `False Positive`) and parent-controller clustering.
  - **Step 2 — Request & Identity Details:** Live Virginia residency check, notice modes (`Initial (45d)`, `Overdue`, `Appeal (60d)`, `AG Packet`), per-broker `+alias` / custom alias domain generator, date stamping, and collapsible optional identifiers (`street_address`, `phone`, `dob`, appeal context).
  - **Step 3 — Live Preview & Inspection:** Updates instantaneously as you type with statutory deadline badge, disclosure-paradox warnings, `mailto:` launch, `.eml` download, copy to clipboard, and Virginia AG complaint packet exports (`.md` / `.json`).
- **Local Request Tracker:** Tracks requests in `localStorage` with the full VCDPA state machine (including single +45-day extension enforcement), row-click bulk updates, Mail Merge CSV export, anonymized stats sharing, overdue indicators, audit trail timeline, and **Export / Import JSON Backup**.

---

## Run Locally

Open `index.html` directly in a browser, or serve statically with any local web server:

```bash
npx --yes serve .
```

To test registry imports, drag and drop any synthetic sample from [`fixtures/`](./fixtures/) (`sample_ca_cppa.csv`, `sample_optery.json`, `sample_markramm.json`) into Step 1’s importer.

## Hosting on GitHub Pages

Because `vcdpa-drop` consists solely of static root files (`index.html`, `styles.css`, `app.js`) with relative asset paths, you can deploy directly from the repository root via **GitHub Pages** with zero build pipeline.

## Shared Opt-Out Families & Statuses

- **Shared Opt-Out Families (Sibling Cascade):** Many people-search sites belong to the same parent controller or use the exact same opt-out form (for example, **PeopleConnect** across Intelius/TruthFinder/InstantCheckmate/USSearch/ZabaSearch, **BeenVerified** across PeopleLooker/NeighborWho/NumberGuru, **InfoTracer**, **Whitepages/411**, **LexisNexis**, and **Acxiom**). When you select a broker in a shared family, `vcdpa-drop` lists its siblings and pre-checks **`Also mark N shared-form sibling(s) Sent`** in the Web Portal Helper (and companion extension) so one submission logs all covered brands at once. Uncheck it anytime to submit individually.
- **Fulfilled vs. Suppressed:** **Fulfilled (`data deleted`)** means the broker deleted your record (`§ 59.1-577(A)(3)`). **Suppressed (`hidden / opted out`)** means the broker kept a minimal suppression-list record and hid/opted out your public profile (`§ 59.1-577(A)(3)` third-party pathway / `§ 59.1-577(A)(5)`). Both mark the broker as resolved.
- **Removal Funnel & Quick Filters (`#tracker`):** **Tracked Requests** displays a segmented progress bar (**Fulfilled / Suppressed** vs. **Active Clock** vs. **Overdue / Denied / Appealed**) alongside 1-click **`Due / Overdue`** (within 7 days or past due), **`Due This Week`**, and **`Appeal / AG Ready`** filter pills.

## Companion Browser Extension

For faster portal opt-outs with automatic `localStorage` sync, a per-tab Side Panel, and strict-aware autofill:

- **[Install from the Chrome Web Store →](https://chromewebstore.google.com/detail/vcdpa-drop-companion/fbcoehpanfdfhalkpiopkobnmnpkibgp)** *(Chrome / Brave / Edge)*
- **[`extension/README.md`](./extension/README.md)** · **[Privacy Policy](./extension/PRIVACY.md)**

---

## Testing

### Unit & Integrity Checks (Zero Dependencies)

Uses Node's built-in `node:test` runner:

```bash
node --check app.js && node --test tests/site-integrity.test.mjs
```

### Headless Browser E2E Suite (Playwright)

```bash
npm install
npm run test:e2e
```

Covers the onboarding hero, 4-step and 11-step walkthrough tours, additive CSV/JSON imports (including markdown-fenced LLM JSON), exposure triage & parent clustering, sender alias modes (including **Masked + `+alias`**), two-tier Email / Virginia AG Complaint exports, batch queue, row-click bulk status updates, Mail Merge CSV export, anonymized stats zero-PII check, HB 638 email composer, selective reset, and strict CSP (zero console errors / zero outbound requests).

Validates:
- `app.js` JavaScript syntax
- Strict CSP (`default-src 'none'`, `connect-src 'none'`, `script-src 'self'`) and zero external CDNs
- Zero server or API references in client code
- Every DOM ID referenced via `$()` in `app.js` exists in `index.html`
- Required VCDPA statutory citations are present
- Synthetic sample files in `fixtures/` are valid CSV/JSON

---

## License

MIT — see [LICENSE](./LICENSE).
