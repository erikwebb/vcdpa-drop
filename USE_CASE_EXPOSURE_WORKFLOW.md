# Use Case: Free Exposure Scan + Client-Only `vcdpa-drop` Enforcement

This document describes a core real-world workflow for a **client-only (local-first)** `vcdpa-drop`: pairing a free third-party exposure scan (such as [**Mozilla Monitor**](https://monitor.mozilla.org/), [**Kanary**](https://www.kanary.com/), or [**Optery Free Basic**](https://www.optery.com/)) as a **discovery layer** with `vcdpa-drop` as a **consumer-originated Virginia VCDPA enforcement and tracking engine**.

---

## 1. Problem Statement

Virginia residents trying to remove their data from people-search sites and data brokers face three interlocking problems:

1. **Authorized-agent paywalls don't carry statutory force in Virginia:** Commercial removal services often gate the highest-visibility consumer brokers (e.g., TruePeopleSearch, Whitepages/411, Intelius/TruthFinder/US Search, SignalHire, Glad I Know) behind expensive top tiers (~$250/yr). Under `Va. Code § 59.1-577`, Virginia does **not** mandate that controllers honor third-party authorized agents, so brokers can ignore or reject automated agent requests in Virginia—whereas they must respond to **consumer-originated** requests within 45 days.
2. **The disclosure paradox:** Importing a 500+ broker directory and emailing every broker blindly risks handing fresh PII (email, street address, phone, DOB) to brokers that never held a record for the consumer in the first place.
3. **White-label broker proliferation:** A single exposure scan showing 35–40 matches typically collapses into a small number of underlying parent controllers and shared backends, plus a handful of false positives (same-name/different-person matches).

### Why Client-Only Fits This Workflow
Moving `vcdpa-drop` to a **100% client-only** browser app eliminates the central server as a PII honey pot:
- All profile identifiers, confirmed exposure evidence, per-broker alias mappings, and 45/60-day audit logs stay strictly in local browser storage (IndexedDB / `localStorage`) with local JSON export/import for backups.
- Dispatch remains inherently consumer-originated via `mailto:` links, downloadable `.eml` files (`Blob` URLs), and tracked web-portal launches—no mail credentials or personal data ever touch a backend.

---

## 2. End-to-End User Workflow

### Step 1: Discovery via Free Exposure Scan
- The user runs a free exposure scan (e.g., [Mozilla Monitor](https://monitor.mozilla.org/), [Kanary](https://www.kanary.com/), or [Optery Basic](https://www.optery.com/)) using minimal inputs—deliberately omitting sensitive fields like Date of Birth when not needed for matching.
- The scan surfaces a concrete list of exposed profiles (typically 25–50 matches) alongside screenshots or profile previews showing exactly which fields are exposed (e.g., current street address, past cities, phone numbers, personal email, job title, relatives).

### Step 2: Triage & Import Confirmed Exposures
- Inside `vcdpa-drop`, the user imports or selects only the brokers surfaced by their scan (rather than queuing the entire 500+ broker registry).
- During triage, the user marks obvious **false positives** (e.g., same-name matches in another city or a different relative's record) as `false_positive` so they are excluded from dispatch.
- Verified hits are tagged `confirmed` with optional lightweight evidence metadata (e.g., exposed field tags like `street_address`, `phone`, `email`, `dob`, and a profile URL or scan date).

### Step 3: Collapse White-Label Clones to Parent Controllers
Real-world exposure scans consistently show heavy backend clustering:
- **PeopleConnect cluster:** Intelius, TruthFinder, US Search (and often NumberGuru / Ownerly) → unified PeopleConnect Suppression Center.
- **Whitepages cluster:** Whitepages, PeopleSearch.com, 411.com → Whitepages opt-out flow.
- **InfoTracer cluster:** InfoTracer, StateRecords.org, CourtRecords.us, StateCourts, RecordsFinder, CourtCaseFinder → shared InfoTracer backend.
- **White-label public-records resellers:** Multiple storefront domains (e.g., SpyFly, Quick Public Records, Public Data Check, Kids Live Safe, Public Information Services, SearchPublicRecords.com, Public Record Reports) sharing an identical search backend.

Targeting the **parent controller** first has two benefits:
1. Fewer manual requests with broader downstream suppression.
2. Stronger VCDPA enforceability—major parent controllers clearly meet `Va. Code § 59.1-576` statutory scope thresholds (100,000+ Virginia consumers, or 25,000+ Virginia consumers with >50% gross revenue from data sales), whereas small white-label storefronts may fall below threshold.

### Step 4: Assign Per-Broker Alias Emails (No Root/Primary Exposure)
To prevent brokers from harvesting a user's primary or root-of-trust email during the opt-out process, `vcdpa-drop` supports three sender-alias modes per request:
1. **Dedicated catch-all alias domain:** `vcdpa-<broker-slug>@<disposable-domain>`
2. **Plus-addressing:** `user+vcdpa-<broker-slug>@<provider>`
3. **Manual per-request alias override:** Paste-in support for randomly generated aliases (e.g., 1Password Masked Emails, Fastmail Masked Emails, or Proton hide-my-email aliases) so users who do not run a catch-all domain can still isolate every broker with a unique, killable address.

### Step 5: Channel-Aware Dispatch (Email vs. Portal-First)
- **Email-intake brokers:** Generate a VCDPA `§ 59.1-577(A)(3)` + `(A)(5)` deletion/opt-out notice and dispatch via `mailto:` or downloadable `.eml`.
- **Portal-first brokers:** High-exposure consumer sites (e.g., ThatsThem, TruePeopleSearch, Glad I Know, Whitepages/411, SignalHire) often lack a working privacy email and require web-form opt-outs. `vcdpa-drop` opens the direct opt-out URL, warns before disclosing extra PII, and lets the user log the submission timestamp and confirmation reference directly into the same VCDPA request tracker.

### Step 6: Local 45/60-Day Tracking, Escalation & AG Packets
- Every dispatched request (email or web portal) enters the local VCDPA state machine:
  `draft` → `sent` → `awaiting_verification` → `extended_45d` → `fulfilled` / `suppressed` / `not_found` / `denied` → `appealed` → `overdue` → `ag_complaint_filed`.
- At **Day 46+** without resolution (or upon denial), the client generates:
  - A Day-46 overdue compliance follow-up (`mailto:` / `.eml`),
  - A formal `Va. Code § 59.1-577(C)` appeal (starting the 60-day appeal clock), and
  - A downloadable **Virginia Attorney General complaint packet** (`.md` + `.json`) automatically populated with the chronological audit trail and any recorded confirmed-exposure evidence.
- Periodically, the user re-runs a free exposure scan to verify removal and detect re-listings.

---

## 3. Client-Only Architecture & Data Model Requirements

To support this use case cleanly in a static/client-only build:

### Broker Registry Schema Extensions
- `parent_controller_slug` *(optional string)*: Links child/white-label broker entries to a canonical parent controller record so the UI can group clones and recommend hitting the parent first.
- `suppression_portal_url` *(optional string)*: Direct URL for multi-brand suppression portals (e.g., PeopleConnect Suppression Center).
- `intake_method` *(`"email" | "web_portal" | "both"`)*: Drives whether the primary CTA is email dispatch or tracked portal launch.

### Local Exposure Triage Model (`ExposureRecord`)
Stored only in browser storage:
```json
{
  "broker_slug": "thatsthem-com",
  "status": "confirmed",
  "discovery_source": "optery_free_scan",
  "discovered_at": "2026-12-23",
  "exposed_fields": ["street_address", "phone", "email", "relatives"],
  "evidence_note": "Full current street address and personal email visible in public preview"
}
```
- Filter views in the Broker Directory: **Confirmed Exposures**, **Parent Controllers Only**, **False Positives**, and **All Imported Brokers**.

### Request Model Additions (`PrivacyRequest`)
- `sender_email_override` *(optional string)*: Allows pasting a one-off Masked Email or hide-my-email alias instead of auto-generating from `alias_domain` / `+alias`.
- `portal_submission_ref` *(optional string)*: Stores confirmation numbers, verification-email notes, or submission dates for portal-first opt-outs.

### Local Persistence & Backup
- Persist profile, imported broker directory, exposure triage records, requests, and audit events in **IndexedDB** (with `localStorage` fallback for lightweight settings).
- Provide **Export State (`.json`)** and **Import State (`.json`)** so the user can keep an encrypted backup of their audit trail (e.g., alongside their password manager backup) and restore across devices with zero cloud dependency.
