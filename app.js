(() => {
  "use strict";

  const STORAGE_KEYS = {
    brokers: "vcdpa_drop_brokers_v1",
    requests: "vcdpa_drop_requests_v1",
    profile: "vcdpa_drop_profile_v1",
    exposures: "vcdpa_drop_exposures_v1",
    imports: "vcdpa_drop_imports_v1",
    tourSeen: "vcdpa_drop_tour_seen_v1",
    overviewOpen: "vcdpa_drop_overview_open_v1",
    hb638Dismissed: "vcdpa_drop_hb638_dismissed_v1",
    cwsDismissed: "vcdpa_drop_cws_dismissed_v1",
  };

  const LLM_CONVERSION_PROMPT = [
    "Convert the redacted data broker exposure report below into a valid JSON array",
    "matching this exact schema (output JSON only, no markdown fences or commentary):",
    "",
    "[",
    "  {",
    '    "name": "Broker Display Name",',
    '    "website": "https://example.com",',
    '    "privacy_email": "",',
    '    "opt_out_url": "",',
    '    "suppression_portal_url": "",',
    '    "parent_controller_slug": "",',
    '    "broker_type": "People Search",',
    '    "sources": ["optery_free_scan"],',
    '    "exposure_status": "confirmed",',
    '    "discovery_source": "optery_free_scan",',
    '    "exposed_fields": ["street_address", "phone", "relatives"],',
    '    "evidence_note": "Confirmed match in public preview.",',
    '    "notes": ""',
    "  }",
    "]",
    "",
    "Rules:",
    "1. Only include entries that appear in the report.",
    "2. Do NOT include any personal data about me (no name, address, phone, email, DOB, or relative names).",
    '3. In "exposed_fields", use only category tags from: street_address, phone, email, dob, relatives, employer.',
    '4. Set "exposure_status" to "confirmed", "false_positive", or "unreviewed".',
    '5. If multiple sites share a known parent controller (e.g., PeopleConnect, Whitepages, InfoTracer), set "parent_controller_slug" to the parent\'s bare domain slug (e.g., "peopleconnect-us", "whitepages-com", "infotracer-com").',
    '6. Leave "privacy_email", "opt_out_url", and "suppression_portal_url" as "" unless explicitly given in the report — do not guess or invent contact details. (vcdpa-drop fills in verified emails/URLs when you also import markramm JSON, CA CPPA CSV, or Optery Directory JSON.)',
    '7. Set "website" to the canonical bare https:// domain (no tracking parameters).',
    "8. Output valid JSON only.",
    "",
    "--- REPORT START ---",
    "[Paste redacted broker list / report text here]",
    "--- REPORT END ---",
  ].join("\n");

  const VA_AG_COMPLAINT_URL = "https://www.oag.state.va.us/consumer-protection/index.php/file-a-complaint";
  const INITIAL_DAYS = 45;
  const EXTENSION_DAYS = 45;
  const APPEAL_DAYS = 60;
  const AG_CURE_DAYS = 30;

  const ALLOWED_TRANSITIONS = {
    draft: ["sent", "withdrawn"],
    sent: ["awaiting_verification", "extended_45d", "fulfilled", "suppressed", "not_found", "denied", "overdue", "withdrawn"],
    awaiting_verification: ["sent", "extended_45d", "fulfilled", "suppressed", "not_found", "denied", "overdue", "withdrawn"],
    extended_45d: ["fulfilled", "suppressed", "not_found", "denied", "overdue", "withdrawn"],
    denied: ["appealed", "ag_complaint_filed", "withdrawn"],
    appealed: ["fulfilled", "suppressed", "not_found", "denied", "overdue", "ag_complaint_filed", "withdrawn"],
    overdue: ["fulfilled", "suppressed", "not_found", "denied", "appealed", "ag_complaint_filed", "withdrawn"],
    fulfilled: [],
    suppressed: [],
    not_found: [],
    ag_complaint_filed: [],
    withdrawn: [],
  };

  const ACTIVE_STATUSES = new Set(["sent", "awaiting_verification", "extended_45d", "appealed"]);

  // Synthetic demo brokers (cleanly mirrors fixtures/, zero NC-licensed data bundled)
  const DEMO_BROKERS = [
    {
      slug: "acme-people-example",
      name: "Acme People Search LLC",
      dba: "",
      website: "https://acme-people.example",
      privacy_email: "privacy@acme-people.example",
      opt_out_url: "https://acme-people.example/remove",
      dsar_portal_url: "https://acme-people.example/privacy",
      suppression_portal_url: "https://acme-people.example/suppression-center",
      parent_controller_slug: "",
      mailing_address: "200 Demo Ave, San Francisco, CA 94105",
      broker_type: "People Search",
      automation_tier: "assisted",
      intake_method: "email_and_web_form",
      sources: ["demo", "ca_cppa", "markramm"],
      external_ids: { ca_cppa: "CA-0002", markramm: "acme-people" },
      disclosures: { collects_geolocation: "No", sells_to_ai_developers: "Yes" },
      notes: "Synthetic parent controller with multi-brand suppression center.",
    },
    {
      slug: "acme-lookup-example",
      name: "Acme Quick Lookup (White-Label)",
      dba: "",
      website: "https://acme-lookup.example",
      privacy_email: "",
      opt_out_url: "https://acme-lookup.example/optout",
      dsar_portal_url: "",
      suppression_portal_url: "https://acme-people.example/suppression-center",
      parent_controller_slug: "acme-people-example",
      mailing_address: "",
      broker_type: "People Search",
      automation_tier: "",
      intake_method: "web_form",
      sources: ["demo"],
      external_ids: {},
      disclosures: {},
      notes: "Synthetic white-label clone linked to parent controller Acme People Search LLC.",
    },
    {
      slug: "example-data-example",
      name: "Example Data Corp",
      dba: "ExampleData",
      website: "https://example-data.example",
      privacy_email: "privacy@example-data.example",
      opt_out_url: "https://example-data.example/opt-out",
      dsar_portal_url: "https://example-data.example/privacy",
      mailing_address: "100 Sample St, Sacramento, CA 95814",
      broker_type: "Marketing",
      automation_tier: "",
      intake_method: "email_and_web_form",
      sources: ["demo", "ca_cppa", "optery"],
      external_ids: { ca_cppa: "CA-0001" },
      disclosures: { collects_geolocation: "Yes", sells_to_ai_developers: "No" },
      notes: "Synthetic marketing broker record for testing merge provenance.",
    },
    {
      slug: "demo-bg-example",
      name: "Demo Background Checks",
      dba: "",
      website: "https://demo-bg.example",
      privacy_email: "",
      opt_out_url: "https://demo-bg.example/optout",
      dsar_portal_url: "",
      mailing_address: "",
      broker_type: "People Search",
      automation_tier: "",
      intake_method: "web_form",
      sources: ["demo", "optery"],
      external_ids: {},
      disclosures: {},
      notes: "Synthetic portal-only broker record.",
    },
    {
      slug: "sample-analytics-example",
      name: "Sample Analytics Inc",
      dba: "SampleMetrics",
      website: "https://sample-analytics.example",
      privacy_email: "dsar@sample-analytics.example",
      opt_out_url: "",
      dsar_portal_url: "",
      mailing_address: "300 Test Blvd Austin TX 78701",
      broker_type: "Analytics",
      automation_tier: "",
      intake_method: "email",
      sources: ["demo", "ca_cppa"],
      external_ids: { ca_cppa: "CA-0003" },
      disclosures: { collects_geolocation: "Yes", sells_to_ai_developers: "Yes" },
      notes: "Synthetic email-only analytics broker.",
    },
    {
      slug: "manual-records-example",
      name: "Manual Records Co",
      dba: "",
      website: "https://manual-records.example",
      privacy_email: "",
      opt_out_url: "",
      dsar_portal_url: "",
      mailing_address: "400 Archive Way, Richmond, VA 23219",
      broker_type: "Public Records",
      automation_tier: "",
      intake_method: "manual",
      sources: ["demo", "ca_cppa"],
      external_ids: { ca_cppa: "CA-0004" },
      disclosures: { collects_geolocation: "No", sells_to_ai_developers: "No" },
      notes: "Synthetic broker requiring manual mailing/lookup.",
    },
  ];

  const DEFAULT_PROFILE = {
    full_name: "",
    email: "",
    city: "",
    state: "VA",
    zip_code: "",
    street_address: "",
    phone: "",
    date_of_birth: "",
    record_emails: "",
    strict_optional_fields: true,
    auto_advance_portal: false,
    alias_mode: "plus",
    alias_domain: "",
    use_plus_alias: true,
    sender_email_override: "",
    override_plus_alias: false,
  };

  const state = {
    brokers: [],
    requests: [],
    exposures: {},
    profile: { ...DEFAULT_PROFILE },
    selectedBrokerSlug: "",
    activeFilter: "all",
    searchQuery: "",
    batchSelected: new Set(),
    trackerSelected: new Set(),
    noticeMode: "initial",
    requestType: "delete_and_opt_out",
    requestDate: todayIso(),
    exportFormat: "eml",
    agFormat: "md",
    activeView: "generator",
    identityCollapsed: false,
    step3ChannelTab: "email",
  };

  const $ = (id) => document.getElementById(id);

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function addDaysIso(isoDate, days) {
    const base = isoDate ? new Date(`${isoDate}T12:00:00Z`) : new Date();
    base.setUTCDate(base.getUTCDate() + days);
    return base.toISOString().slice(0, 10);
  }

  function daysBetween(fromIso, toIso) {
    const a = new Date(`${fromIso}T12:00:00Z`).getTime();
    const b = new Date(`${toIso}T12:00:00Z`).getTime();
    return Math.round((b - a) / 86400000);
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = String(v);
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, String(v));
    }
    for (const child of Array.isArray(children) ? children : [children]) {
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  let toastTimer = null;
  function showToast(msg, isError = false) {
    const t = $("toast");
    $("toast-message").textContent = msg;
    t.classList.toggle("error", isError);
    t.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add("hidden"), isError ? 7000 : 5200);
  }

  function safeJsonParse(raw, fallback) {
    try {
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }

  function loadLocalState() {
    const storedBrokers = safeJsonParse(localStorage.getItem(STORAGE_KEYS.brokers), null);
    state.brokers = Array.isArray(storedBrokers) ? storedBrokers : [];

    const storedRequests = safeJsonParse(localStorage.getItem(STORAGE_KEYS.requests), []);
    state.requests = Array.isArray(storedRequests) ? storedRequests : [];

    const storedExposures = safeJsonParse(localStorage.getItem(STORAGE_KEYS.exposures), {});
    state.exposures = storedExposures && typeof storedExposures === "object" && !Array.isArray(storedExposures)
      ? storedExposures
      : {};

    const storedImports = safeJsonParse(localStorage.getItem(STORAGE_KEYS.imports), []);
    state.importHistory = Array.isArray(storedImports) ? storedImports : [];

    const storedProfile = safeJsonParse(localStorage.getItem(STORAGE_KEYS.profile), null);
    if (storedProfile && typeof storedProfile === "object") {
      state.profile = { ...DEFAULT_PROFILE, ...storedProfile };
      if (typeof state.profile.strict_optional_fields !== "boolean") {
        state.profile.strict_optional_fields = true;
      }
      if (!["plus", "domain", "override", "primary"].includes(state.profile.alias_mode)) {
        if ((state.profile.sender_email_override || "").trim()) state.profile.alias_mode = "override";
        else if ((state.profile.alias_domain || "").trim()) state.profile.alias_mode = "domain";
        else state.profile.alias_mode = state.profile.use_plus_alias === false ? "primary" : "plus";
      }
    }

    // Leave selectedBrokerSlug blank so renderBrokerSelector picks the first alphabetical Not Started broker
    state.selectedBrokerSlug = "";
  }

  function emitBridgeEvent(name, detail = {}) {
    try {
      window.dispatchEvent(new CustomEvent(name, { detail }));
    } catch {
      /* ignore */
    }
  }

  function persistBrokers() {
    try {
      localStorage.setItem(STORAGE_KEYS.brokers, JSON.stringify(state.brokers));
      emitBridgeEvent("vcdpa-drop:state-changed", { key: STORAGE_KEYS.brokers });
    } catch {
      /* ignore quota errors */
    }
  }

  function persistRequests() {
    try {
      localStorage.setItem(STORAGE_KEYS.requests, JSON.stringify(state.requests));
      emitBridgeEvent("vcdpa-drop:state-changed", { key: STORAGE_KEYS.requests });
    } catch {
      /* ignore quota errors */
    }
    updateTrackerBadge();
  }

  function persistProfile() {
    try {
      localStorage.setItem(STORAGE_KEYS.profile, JSON.stringify(state.profile));
      emitBridgeEvent("vcdpa-drop:state-changed", { key: STORAGE_KEYS.profile });
    } catch {
      /* ignore quota errors */
    }
  }

  function persistExposures() {
    try {
      localStorage.setItem(STORAGE_KEYS.exposures, JSON.stringify(state.exposures));
      emitBridgeEvent("vcdpa-drop:state-changed", { key: STORAGE_KEYS.exposures });
    } catch {
      /* ignore quota errors */
    }
  }

  function persistImports() {
    try {
      localStorage.setItem(STORAGE_KEYS.imports, JSON.stringify(state.importHistory || []));
    } catch {
      /* ignore quota errors */
    }
  }

  async function sha256Hex(text) {
    try {
      if (typeof crypto !== "undefined" && crypto.subtle && typeof TextEncoder !== "undefined") {
        const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text || "")));
        return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
      }
    } catch {
      /* ignore */
    }
    return "";
  }

  const EXPOSED_FIELD_ALIASES = {
    email_address: "email",
    "e-mail": "email",
    email: "email",
    address: "street_address",
    home_address: "street_address",
    mailing_address: "street_address",
    street_address: "street_address",
    phone_number: "phone",
    telephone: "phone",
    phone: "phone",
    date_of_birth: "dob",
    birthdate: "dob",
    dob: "dob",
    relatives: "relatives",
    employer: "employer",
  };

  function normalizeExposedFields(fields) {
    if (!Array.isArray(fields)) return [];
    const out = new Set();
    for (const raw of fields) {
      const key = String(raw || "").trim().toLowerCase().replace(/\s+/g, "_");
      if (!key) continue;
      out.add(EXPOSED_FIELD_ALIASES[key] || key);
    }
    return Array.from(out);
  }

  function getExposure(slug) {
    const rec = state.exposures[slug];
    if (!rec) {
      return {
        broker_slug: slug,
        status: "unreviewed",
        discovery_source: "",
        discovered_at: "",
        exposed_fields: [],
        evidence_note: "",
        profile_url: "",
      };
    }
    return {
      ...rec,
      exposed_fields: normalizeExposedFields(rec.exposed_fields),
      profile_url: normalizeUrl(rec.profile_url || ""),
    };
  }

  function updateExposure(slug, patch) {
    const current = getExposure(slug);
    state.exposures[slug] = {
      ...current,
      ...patch,
      broker_slug: slug,
      discovered_at: current.discovered_at || (patch.status && patch.status !== "unreviewed" ? todayIso() : ""),
    };
    persistExposures();
  }

  // ── Client-side Registry Parsing & Merging ──────────────────────────

  function normKey(k) {
    return String(k || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  }

  function normalizeDomain(urlOrDomain) {
    const raw = String(urlOrDomain || "").trim();
    if (!raw) return "";
    try {
      const u = new URL(raw.includes("://") ? raw : `https://${raw}`);
      return u.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    } catch {
      return raw.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
    }
  }

  function normalizeUrl(url) {
    const raw = String(url || "").trim();
    if (!raw || raw.includes(" ") || raw.startsWith("<")) return "";
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return "";
    if (raw.includes(".")) return `https://${raw}`;
    return "";
  }

  function extractEmail(val) {
    const m = String(val || "").match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/);
    return m ? m[0].toLowerCase() : "";
  }

  function slugify(text) {
    return String(text || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "broker";
  }

  function makeBrokerSlug(name, website = "") {
    const domain = normalizeDomain(website);
    if (domain) return slugify(domain);
    const stripped = String(name || "")
      .replace(/[,.]/g, " ")
      .replace(/\b(inc|incorporated|llc|l\.l\.c|corp|corporation|co|company|ltd|limited|lp|llp)\.?$/i, "")
      .trim();
    return slugify(stripped || name);
  }

  function inferIntake(b) {
    const hasEmail = Boolean(b.privacy_email);
    const hasWeb = Boolean(b.opt_out_url || b.dsar_portal_url);
    if (hasEmail && hasWeb) return "email_and_web_form";
    if (hasEmail) return "email";
    if (hasWeb) return "web_form";
    return "manual";
  }

  function parseCsv(text) {
    const cleaned = text.replace(/^\uFEFF/, "");
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      const next = cleaned[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r" && next === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
        i += 1;
      } else if (ch === "\n" || ch === "\r") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
    if (field.length || row.length) {
      row.push(field);
      rows.push(row);
    }
    if (!rows.length) return [];
    const headers = rows[0].map((h) => h.trim());
    return rows.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = r[idx] !== undefined ? r[idx].trim() : "";
      });
      return obj;
    });
  }

  function pick(row, candidates) {
    const normalized = {};
    for (const [k, v] of Object.entries(row)) {
      normalized[normKey(k)] = v;
    }
    for (const c of candidates) {
      const val = normalized[c];
      if (val !== undefined && val !== null && String(val).trim()) {
        return String(val).trim();
      }
    }
    return "";
  }

  function pickTokens(row, requiredTokens) {
    for (const [k, v] of Object.entries(row)) {
      if (v === undefined || v === null || !String(v).trim()) continue;
      const tokens = normKey(k).split("_").filter(Boolean);
      if (requiredTokens.every((t) => tokens.includes(t))) {
        return String(v).trim();
      }
    }
    return "";
  }

  function stripMarkdownFences(raw) {
    const trimmed = String(raw || "").trim();
    const fence = trimmed.match(/^```(?:json|csv)?\s*([\s\S]*?)\s*```$/i);
    return fence ? fence[1].trim() : trimmed;
  }

  function parseRegistryText(text, filename, adapter) {
    const cleanText = stripMarkdownFences(text);
    let resolved = adapter;
    if (resolved === "auto") {
      if (cleanText.startsWith("[") || cleanText.startsWith("{")) {
        const parsed = JSON.parse(cleanText);
        if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.brokers)) resolved = "markramm";
        else if (
          Array.isArray(parsed) &&
          parsed.some((x) => x && (Array.isArray(x.opt_out_urls) || "optery_support_tier" in x || "opt_out_guide_url" in x))
        ) resolved = "optery";
        else resolved = "custom";
      } else if (filename.toLowerCase().endsWith(".csv") || cleanText.includes(",")) {
        resolved = "ca_cppa";
      } else {
        resolved = "custom";
      }
    }

    if (resolved === "ca_cppa") {
      const rows = parseCsv(cleanText);
      return {
        source: "ca_cppa",
        brokers: rows.map((row) => {
          const name = pick(row, ["data_broker_name", "business_name", "entity_name", "company_name", "company", "broker_name", "name"]);
          if (!name) return null;
          const website = normalizeUrl(pick(row, ["website", "primary_website", "business_website", "company_website", "web_address", "url"]));
          const privacy_email = extractEmail(
            pick(row, ["privacy_email", "email", "email_address", "contact_email", "consumer_request_email", "opt_out_email"]) ||
            pickTokens(row, ["email"])
          );
          const rawOpt = pick(row, ["opt_out_url", "opt_out_link", "link_to_opt_out", "how_to_opt_out", "deletion_url", "privacy_rights_url", "opt_out_instructions"]) ||
            pickTokens(row, ["opt", "out"]);
          const opt_out_url = rawOpt && (rawOpt.includes(".") || rawOpt.toLowerCase().includes("http")) ? normalizeUrl(rawOpt) : "";
          const rawDsar = pick(row, ["dsar_portal_url", "request_url", "delete_request_url", "privacy_policy_url", "privacy_policy"]) ||
            pickTokens(row, ["privacy", "url"]);
          const dsar_portal_url = rawDsar && (rawDsar.includes(".") || rawDsar.toLowerCase().includes("http")) ? normalizeUrl(rawDsar) : "";
          const regId = pick(row, ["registration_id", "reg_id", "id", "ca_reg_id", "vt_reg_id", "tx_reg_id", "registration_number", "registration_no"]);
          const disclosures = {};
          const geo = pickTokens(row, ["geolocation"]);
          const sens = pickTokens(row, ["sensitive"]);
          const ai = pickTokens(row, ["ai"]);
          const gov = pickTokens(row, ["government"]);
          if (geo) disclosures.collects_geolocation = geo;
          if (sens) disclosures.collects_sensitive_data = sens;
          if (ai) disclosures.sells_to_ai_developers = ai;
          if (gov) disclosures.sells_to_government = gov;
          const isCa = Boolean(row.data_broker_name || (regId && String(regId).startsWith("CA-")) || adapter === "ca_cppa");
          const sourceName = isCa ? "ca_cppa" : "state_registry";
          const b = {
            slug: makeBrokerSlug(name, website),
            name,
            dba: pick(row, ["dba", "doing_business_as", "other_names", "trade_name"]),
            website,
            privacy_email,
            opt_out_url,
            dsar_portal_url,
            mailing_address: pick(row, ["physical_address", "mailing_address", "address", "business_address", "principal_address"]),
            broker_type: pick(row, ["broker_type", "category", "business_type", "type"]),
            automation_tier: "",
            sources: [sourceName],
            external_ids: regId ? { [sourceName]: regId } : {},
            disclosures,
            notes: "",
          };
          b.intake_method = inferIntake(b);
          return b;
        }).filter(Boolean),
      };
    }

    const payload = JSON.parse(cleanText);
    const items = Array.isArray(payload)
      ? payload
      : (payload.brokers || payload.data || payload.items || payload.exposures || payload.matches || payload.results || []);
    if (!Array.isArray(items)) throw new Error("JSON registry must be an array or contain a brokers/exposures array.");

    return {
      source: resolved,
      brokers: items.map((item) => {
        if (!item || typeof item !== "object") return null;
        const name = pick(item, ["name", "broker_name", "company", "title", "id"]);
        if (!name) return null;
        const website = normalizeUrl(pick(item, ["website", "domain", "url", "homepage"]));
        let opt_out_url = normalizeUrl(pick(item, ["opt_out_url", "opt_out_link", "optout_url", "direct_opt_out_url", "removal_url"]));
        if (!opt_out_url && Array.isArray(item.opt_out_urls) && item.opt_out_urls.length) {
          opt_out_url = normalizeUrl(String(item.opt_out_urls[0]));
        }
        const dsar_portal_url = normalizeUrl(pick(item, ["dsar_portal_url", "dsar_url", "privacy_url", "request_url"]));
        const suppression_portal_url = normalizeUrl(pick(item, ["suppression_portal_url", "suppression_url"]));
        const parent_controller_slug = String(item.parent_controller_slug || "").trim().toLowerCase();
        let rawEmail = pick(item, ["privacy_email", "opt_out_email", "email", "contact_email"]);
        if (!rawEmail && item.contact && typeof item.contact === "object") {
          rawEmail = pick(item.contact, ["email", "privacy_email", "support_email"]);
        }
        const exposureStatusRaw = String(item.exposure_status || "").trim().toLowerCase();
        const b = {
          slug: item.slug ? String(item.slug).trim() : makeBrokerSlug(name, website),
          name,
          dba: String(item.dba || "").trim(),
          website,
          privacy_email: extractEmail(rawEmail),
          opt_out_url,
          dsar_portal_url,
          suppression_portal_url,
          parent_controller_slug,
          mailing_address: String(item.mailing_address || "").trim(),
          broker_type: pick(item, ["broker_type", "category", "type"]),
          automation_tier: pick(item, ["automation_tier", "tier", "difficulty"]),
          sources: Array.isArray(item.sources) && item.sources.length ? [...item.sources] : [resolved],
          external_ids: item.external_ids && typeof item.external_ids === "object"
            ? { ...item.external_ids }
            : (item.id && resolved === "markramm" ? { markramm: String(item.id) } : {}),
          disclosures: item.disclosures && typeof item.disclosures === "object" ? { ...item.disclosures } : {},
          notes: pick(item, ["notes", "summary", "description", "opt_out_guide"]),
          _exposure: ["confirmed", "false_positive", "unreviewed"].includes(exposureStatusRaw)
            ? {
                status: exposureStatusRaw,
                discovery_source: String(item.discovery_source || resolved).trim(),
                discovered_at: String(item.discovered_at || todayIso()).trim(),
                exposed_fields: normalizeExposedFields(item.exposed_fields),
                evidence_note: String(item.evidence_note || "").trim(),
                profile_url: normalizeUrl(item.profile_url || ""),
              }
            : null,
        };
        b.intake_method = inferIntake(b);
        return b;
      }).filter(Boolean),
    };
  }

  function normalizeMatchName(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/[,.]/g, " ")
      .replace(/\b(inc|incorporated|llc|l\.l\.c|corp|corporation|co|company|ltd|limited|lp|llp)\b/g, "")
      .replace(/[^a-z0-9]+/g, "")
      .trim();
  }

  function mergeBrokersIntoStore(incomingList) {
    const bySlug = new Map(state.brokers.map((b) => [b.slug, b]));
    const byNormName = new Map();
    for (const b of state.brokers) {
      const k = normalizeMatchName(b.name);
      if (k && !byNormName.has(k)) byNormName.set(k, b.slug);
    }

    const prevSelected = bySlug.get(state.selectedBrokerSlug);
    const prevSelectedIntake = prevSelected ? prevSelected.intake_method : "";
    const prevConfirmedSlugs = new Set(
      state.brokers.filter((b) => getExposure(b.slug).status === "confirmed").map((b) => b.slug)
    );

    let inserted = 0;
    let updated = 0;
    let exposuresImported = 0;
    const incomingConfirmedSlugs = new Set();
    for (const rawInc of incomingList) {
      const { _exposure, ...inc } = rawInc;
      const normName = normalizeMatchName(inc.name);
      const incDomain = normalizeDomain(inc.website);
      let matchedSlug = null;
      if (bySlug.has(inc.slug)) {
        matchedSlug = inc.slug;
      } else if (normName && byNormName.has(normName)) {
        const candidate = bySlug.get(byNormName.get(normName));
        const candDomain = candidate ? normalizeDomain(candidate.website) : "";
        // Only fall back to name matching when at least one side lacks a domain,
        // so distinct sites like peoplesearch.com vs people-search.org never collide.
        if (candidate && (!incDomain || !candDomain || incDomain === candDomain)) {
          matchedSlug = candidate.slug;
        }
      }
      const targetSlug = matchedSlug || inc.slug;

      if (_exposure) {
        updateExposure(targetSlug, _exposure);
        exposuresImported += 1;
        if (_exposure.status === "confirmed") {
          incomingConfirmedSlugs.add(targetSlug);
        }
      }

      const existing = matchedSlug ? bySlug.get(matchedSlug) : null;
      if (existing) {
        const merged = {
          ...existing,
          name: existing.name || inc.name,
          dba: existing.dba || inc.dba,
          website: existing.website || inc.website,
          privacy_email: existing.privacy_email || inc.privacy_email,
          opt_out_url: existing.opt_out_url || inc.opt_out_url,
          dsar_portal_url: existing.dsar_portal_url || inc.dsar_portal_url,
          suppression_portal_url: existing.suppression_portal_url || inc.suppression_portal_url || "",
          parent_controller_slug: existing.parent_controller_slug || inc.parent_controller_slug || "",
          mailing_address: existing.mailing_address || inc.mailing_address,
          broker_type: existing.broker_type || inc.broker_type,
          automation_tier: existing.automation_tier || inc.automation_tier,
          sources: Array.from(new Set([...(existing.sources || []), ...(inc.sources || [])])).sort(),
          external_ids: { ...(existing.external_ids || {}), ...(inc.external_ids || {}) },
          disclosures: { ...(existing.disclosures || {}), ...(inc.disclosures || {}) },
          notes: inc.notes && !(existing.notes || "").includes(inc.notes)
            ? [existing.notes, inc.notes].filter(Boolean).join("\n\n")
            : (existing.notes || ""),
        };
        merged.intake_method = inferIntake(merged);
        bySlug.set(existing.slug, merged);
        if (normName && !byNormName.has(normName)) byNormName.set(normName, existing.slug);
        updated += 1;
      } else {
        bySlug.set(inc.slug, inc);
        if (normName && !byNormName.has(normName)) byNormName.set(normName, inc.slug);
        inserted += 1;
      }
    }
    state.brokers = Array.from(bySlug.values()).sort((a, b) => a.name.localeCompare(b.name));
    if (!bySlug.has(state.selectedBrokerSlug) && state.brokers.length) {
      state.selectedBrokerSlug = "";
    }
    const nextSelected = bySlug.get(state.selectedBrokerSlug);
    const selectedEnriched = Boolean(
      prevSelected && nextSelected && prevSelectedIntake === "manual" && nextSelected.intake_method !== "manual"
    );
    persistBrokers();
    let scanDiff = null;
    if (exposuresImported > 0 && prevConfirmedSlugs.size > 0) {
      const newlyConfirmed = [...incomingConfirmedSlugs].filter((s) => !prevConfirmedSlugs.has(s));
      const stillConfirmed = [...incomingConfirmedSlugs].filter((s) => prevConfirmedSlugs.has(s));
      const clearedConfirmed = [...prevConfirmedSlugs].filter((s) => !incomingConfirmedSlugs.has(s));
      scanDiff = { newlyConfirmed, stillConfirmed, clearedConfirmed };
    }
    return { inserted, updated, total: state.brokers.length, exposuresImported, selectedEnriched, scanDiff };
  }

  // ── VCDPA Templates & Dispatch Builders ─────────────────────────────

  const CONTROLLER_CLUSTERS = [
    { label: "PeopleConnect", domains: ["peopleconnect.us", "intelius.com", "truthfinder.com", "instantcheckmate.com", "ussearch.com", "zabasearch.com", "addresses.com", "classmates.com", "anywho.com", "publicrecordsnow.com", "allareacodes.com", "emailfinder.com", "phonesbook.com", "thecontrol.com"] },
    { label: "BeenVerified", domains: ["beenverified.com", "peoplelooker.com", "neighborwho.com", "numberguru.com", "ownerly.com", "bumper.com", "reversephonecheck.com"] },
    { label: "InfoTracer", domains: ["infotracer.com", "courtrecords.us", "staterecords.org", "countyrecords.org", "arrestfacts.com", "recordsfinder.com"] },
    { label: "National Data Analytics / SpyFly", domains: ["publicdatacheck.com", "publicrecordreports.com", "quickpublicrecords.com", "searchpublicrecords.com", "spyfly.com"] },
    { label: "Whitepages", domains: ["whitepages.com", "411.com"] },
    { label: "LexisNexis", domains: ["lexisnexis.com", "accurint.com", "bridgerinsight.com"] },
    { label: "Acxiom", domains: ["acxiom.com", "aboutthedata.com"] },
  ];

  function getBrokerClusterInfo(b) {
    if (!b) return null;
    const hosts = [b.website, b.opt_out_url, b.suppression_portal_url, b.dsar_portal_url]
      .filter(Boolean)
      .map(normalizeDomain);
    for (let i = 0; i < CONTROLLER_CLUSTERS.length; i++) {
      if (hosts.some((h) => CONTROLLER_CLUSTERS[i].domains.some((d) => h === d || h.endsWith(`.${d}`)))) {
        return { key: `cluster:${i}`, label: CONTROLLER_CLUSTERS[i].label };
      }
    }
    return null;
  }

  function normMailingAddr(addr) {
    const norm = String(addr || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    return norm.length >= 15 ? norm : "";
  }

  function normPortalPathUrl(u) {
    if (!u) return "";
    try {
      const parsed = new URL(u);
      const p = parsed.pathname.replace(/\/+$/, "");
      if (!p || p === "/") return "";
      return `${parsed.hostname.replace(/^www\./, "").toLowerCase()}${p.toLowerCase()}`;
    } catch {
      return "";
    }
  }

  function getDistinctiveOptOutPath(u) {
    if (!u) return "";
    try {
      const p = new URL(u).pathname.replace(/\/+$/, "").toLowerCase();
      const segs = p.split("/").filter(Boolean);
      if (segs.length >= 2 && p.length >= 14) return p;
      return "";
    } catch {
      return "";
    }
  }

  function getBrokerFamilyGroup(b) {
    if (!b) return null;
    const cluster = getBrokerClusterInfo(b);
    if (cluster) return cluster;
    if (b.parent_controller_slug) {
      const parent = state.brokers.find((x) => x.slug === b.parent_controller_slug);
      return { key: `parent:${b.parent_controller_slug}`, label: parent ? parent.name : b.parent_controller_slug };
    }
    const email = String(b.privacy_email || "").trim().toLowerCase();
    if (email) return { key: `email:${email}`, label: `Shared email (${email})` };
    const addr = normMailingAddr(b.mailing_address);
    if (addr) return { key: `addr:${addr}`, label: `Shared address (${b.mailing_address.trim().slice(0, 32)})` };
    const portalUrl = normPortalPathUrl(b.suppression_portal_url || b.opt_out_url || b.dsar_portal_url);
    if (portalUrl) return { key: `url:${portalUrl}`, label: `Shared portal (${portalUrl})` };
    const distPath = getDistinctiveOptOutPath(b.suppression_portal_url || b.opt_out_url || b.dsar_portal_url);
    if (distPath) return { key: `path:${distPath}`, label: `Shared form path (${distPath})` };
    return null;
  }

  function getSiblingMatches(broker) {
    if (!broker) return [];
    const cluster = getBrokerClusterInfo(broker);
    const portalKey = normPortalPathUrl(broker.suppression_portal_url || broker.opt_out_url || broker.dsar_portal_url);
    const distPath = getDistinctiveOptOutPath(broker.suppression_portal_url || broker.opt_out_url || broker.dsar_portal_url);
    const email = String(broker.privacy_email || "").trim().toLowerCase();
    const addr = normMailingAddr(broker.mailing_address);
    const parentSlug = broker.parent_controller_slug || "";
    const matches = [];
    for (const other of state.brokers) {
      if (other.slug === broker.slug) continue;
      if (getExposure(other.slug).status === "false_positive") continue;
      let confidence = "";
      let reason = "";
      if ((parentSlug && (other.slug === parentSlug || other.parent_controller_slug === parentSlug)) || other.parent_controller_slug === broker.slug) {
        confidence = "high";
        reason = "parent link";
      } else if (cluster && getBrokerClusterInfo(other)?.key === cluster.key) {
        confidence = "high";
        reason = cluster.label;
      } else if (email && String(other.privacy_email || "").trim().toLowerCase() === email) {
        confidence = "high";
        reason = "same privacy email";
      } else if (addr && normMailingAddr(other.mailing_address) === addr) {
        confidence = "high";
        reason = "same mailing address";
      } else if (portalKey && normPortalPathUrl(other.suppression_portal_url || other.opt_out_url || other.dsar_portal_url) === portalKey) {
        confidence = "high";
        reason = "same portal URL";
      } else if (distPath && getDistinctiveOptOutPath(other.suppression_portal_url || other.opt_out_url || other.dsar_portal_url) === distPath) {
        confidence = "medium";
        reason = `same form path (${distPath})`;
      }
      if (confidence) matches.push({ broker: other, confidence, reason });
    }
    return matches;
  }

  function getSiblingBrokers(broker) {
    return getSiblingMatches(broker).map((m) => m.broker);
  }

  function getSelectedBroker() {
    return state.brokers.find((b) => b.slug === state.selectedBrokerSlug) || state.brokers[0] || null;
  }

  function getLatestRequestForBroker(slug) {
    if (!slug) return null;
    let best = null;
    for (const r of state.requests) {
      if (r.broker_slug !== slug) continue;
      if (!best || Number(r.id) > Number(best.id)) best = r;
    }
    return best;
  }

  function formatOptionTrackerTag(req) {
    if (!req) return "";
    if (isRequestOverdue(req)) return "⚠ OVERDUE";
    if (req.status === "fulfilled" || req.status === "suppressed" || req.status === "not_found") {
      return `✓ ${req.status.replace(/_/g, " ").toUpperCase()}`;
    }
    if (req.status === "sent") return "✓ SENT";
    return `• ${req.status.replace(/_/g, " ").toUpperCase()}`;
  }

  function brokerMatchesFilter(b, filter) {
    const exp = getExposure(b.slug);
    if (filter === "not_started") return !getLatestRequestForBroker(b.slug);
    if (filter === "tracked") return Boolean(getLatestRequestForBroker(b.slug));
    if (filter === "confirmed") return exp.status === "confirmed";
    if (filter === "false_positive") return exp.status === "false_positive";
    if (filter === "parents") return !b.parent_controller_slug;
    if (filter === "email") return Boolean(b.privacy_email);
    if (filter === "web_form") return Boolean(b.opt_out_url || b.dsar_portal_url || b.suppression_portal_url);
    if (filter === "manual") return b.intake_method === "manual";
    return true;
  }

  function filteredBrokers() {
    const q = state.searchQuery.trim().toLowerCase();
    const f = state.activeFilter;
    return state.brokers.filter((b) => {
      if (!brokerMatchesFilter(b, f)) return false;
      if (q) {
        const exp = getExposure(b.slug);
        const hay = [
          b.name,
          b.dba,
          b.website,
          b.broker_type,
          b.parent_controller_slug || "",
          exp.evidence_note || "",
          (b.sources || []).join(" "),
        ].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderConfirmedProgress() {
    const wrap = $("confirmed-progress-wrap");
    const confirmed = state.brokers.filter((b) => getExposure(b.slug).status === "confirmed");
    if (!confirmed.length) {
      wrap.classList.add("hidden");
      return;
    }
    const submitted = confirmed.filter((b) => {
      const req = getLatestRequestForBroker(b.slug);
      return req && req.status !== "draft";
    }).length;
    const resolved = confirmed.filter((b) => {
      const req = getLatestRequestForBroker(b.slug);
      return req && ["fulfilled", "suppressed", "not_found"].includes(req.status);
    }).length;
    const pct = Math.round((submitted / confirmed.length) * 100);
    const resPart = resolved ? ` • ${resolved} resolved` : "";
    $("confirmed-progress-text").textContent = `${submitted} / ${confirmed.length} submitted (${pct}%)${resPart}`;
    $("confirmed-progress-fill").style.width = `${pct}%`;
    wrap.classList.remove("hidden");
  }

  function renderScanDiffBanner(scanDiff) {
    const banner = $("scan-diff-banner");
    if (!banner) return;
    if (!scanDiff) {
      banner.classList.add("hidden");
      banner.innerHTML = "";
      return;
    }
    const { newlyConfirmed, stillConfirmed, clearedConfirmed } = scanDiff;
    banner.innerHTML = "";

    const head = el("div", { class: "scan-diff-head" });
    head.appendChild(el("strong", {
      text: `Re-Scan Comparison: ${newlyConfirmed.length} new • ${stillConfirmed.length} still exposed • ${clearedConfirmed.length} cleared`,
    }));
    const dismissBtn = el("button", {
      type: "button",
      class: "btn btn-outline btn-xs",
      text: "Dismiss",
      onClick: () => banner.classList.add("hidden"),
    });
    head.appendChild(dismissBtn);
    banner.appendChild(head);

    if (clearedConfirmed.length) {
      const names = clearedConfirmed
        .slice(0, 5)
        .map((s) => state.brokers.find((b) => b.slug === s)?.name || s);
      const extra = clearedConfirmed.length > 5 ? ` (+${clearedConfirmed.length - 5} more)` : "";
      banner.appendChild(el("div", {
        class: "muted-xs",
        text: `No longer listed in new scan: ${names.join(", ")}${extra}`,
      }));

      const actions = el("div", { class: "scan-diff-actions" });
      actions.appendChild(el("button", {
        type: "button",
        class: "btn btn-emerald btn-xs",
        text: `Mark ${clearedConfirmed.length} Cleared as Fulfilled`,
        onClick: () => {
          const today = todayISO();
          let updatedReqs = 0;
          for (const slug of clearedConfirmed) {
            const curExp = getExposure(slug);
            const note = [curExp.evidence_note, `Cleared in re-scan ${today}`].filter(Boolean).join(" • ");
            updateExposure(slug, { status: "unreviewed", evidence_note: note });
            const req = getLatestRequestForBroker(slug);
            if (req && !["fulfilled", "suppressed", "not_found", "withdrawn"].includes(req.status)) {
              if (transitionRequest(req.id, "fulfilled", `Cleared in re-scan ${today}`)) {
                updatedReqs += 1;
              }
            }
          }
          banner.classList.add("hidden");
          renderBrokerSelector();
          updateLivePreview();
          renderTracker();
          showToast(`Cleared ${clearedConfirmed.length} broker(s) from Confirmed (${updatedReqs} request(s) marked fulfilled).`);
        },
      }));
      banner.appendChild(actions);
    }
    banner.classList.remove("hidden");
  }

  function renderFilterCounts() {
    document.querySelectorAll("#intake-chips [data-filter-count]").forEach((span) => {
      const f = span.dataset.filterCount;
      const count = f === "all"
        ? state.brokers.length
        : state.brokers.filter((b) => brokerMatchesFilter(b, f)).length;
      span.textContent = `(${count})`;
    });
    renderConfirmedProgress();
  }

  function buildSenderEmail(profile, broker) {
    const mode = profile.alias_mode || "plus";
    const slug = broker ? broker.slug : "broker";
    const withPlus = (addr) => {
      if (!addr.includes("@")) return addr;
      const [local, host] = addr.split("@");
      const baseLocal = local.split("+")[0];
      return `${baseLocal}+vcdpa-drop-${slug.slice(0, 24)}@${host}`;
    };
    if (mode === "override") {
      const base = (profile.sender_email_override || "").trim() || (profile.email || "").trim();
      return profile.override_plus_alias ? withPlus(base) : base;
    }
    if (mode === "domain") {
      const domain = (profile.alias_domain || "").trim().replace(/^@/, "").toLowerCase();
      if (domain) return `vcdpa-${slug.slice(0, 32)}@${domain}`;
      return (profile.email || "").trim();
    }
    if (mode === "plus") {
      return withPlus((profile.email || "").trim());
    }
    return (profile.email || "").trim();
  }

  function syncAliasModeUi() {
    const mode = state.profile.alias_mode || "plus";
    document.querySelectorAll("#alias-mode-group .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.aliasMode === mode);
    });
    $("alias-domain-field").classList.toggle("hidden", mode !== "domain");
    $("alias-override-field").classList.toggle("hidden", mode !== "override");
  }

  function parseRecordEmails(profile, senderEmail) {
    const senderLower = (senderEmail || "").trim().toLowerCase();
    return (profile.record_emails || "")
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter((s) => s && s.toLowerCase() !== senderLower);
  }

  function getAliasRecommendation(broker, currentMode) {
    if (!broker) return null;
    const exp = getExposure(broker.slug);
    const hasEmailTag = (exp.exposed_fields || []).includes("email");

    if (exp.status === "false_positive") {
      return {
        tone: "rec-skip",
        text: "Marked False Positive — skip sending so you don't expose any identifier to this broker.",
        actionLabel: "",
        actionMode: "",
      };
    }
    if (exp.status === "confirmed" && hasEmailTag) {
      return {
        tone: "rec-ok",
        text: "Email confirmed exposed — Primary is fine here (or keep an alias to filter replies & spot resale).",
        actionLabel: currentMode !== "primary" ? "Use Primary" : "",
        actionMode: currentMode !== "primary" ? "primary" : "",
      };
    }
    if (exp.status === "confirmed") {
      return {
        tone: "",
        text: "Recommended: +alias, Domain, or Masked — email isn't tagged as exposed on this broker.",
        actionLabel: currentMode === "primary" ? "Switch to +alias" : "",
        actionMode: currentMode === "primary" ? "plus" : "",
      };
    }
    return {
      tone: "",
      text: "Recommended: +alias, Domain, or Masked — avoid giving your primary email to an unverified broker.",
      actionLabel: currentMode === "primary" ? "Switch to +alias" : "",
      actionMode: currentMode === "primary" ? "plus" : "",
    };
  }

  function renderAliasRecommendation(broker) {
    const box = $("alias-recommendation");
    const rec = getAliasRecommendation(broker, state.profile.alias_mode || "plus");
    box.innerHTML = "";
    if (!rec) {
      box.className = "alias-rec hidden";
      return;
    }
    box.className = `alias-rec${rec.tone ? ` ${rec.tone}` : ""}`;
    box.appendChild(el("span", { text: rec.text }));
    if (rec.actionLabel && rec.actionMode) {
      box.appendChild(el("button", {
        type: "button",
        class: "link-btn",
        text: rec.actionLabel,
        onclick: () => {
          state.profile.alias_mode = rec.actionMode;
          state.profile.use_plus_alias = rec.actionMode === "plus";
          persistProfile();
          syncAliasModeUi();
          updateLivePreview();
        },
      }));
    }
  }

  function resolveOptionalIdentifiers(profile, broker, senderEmail) {
    const exp = broker ? getExposure(broker.slug) : { status: "unreviewed", exposed_fields: [] };
    const isConfirmed = exp.status === "confirmed";
    const fields = new Set(isConfirmed ? (exp.exposed_fields || []) : []);
    const strict = profile.strict_optional_fields !== false;

    const rawStreet = (profile.street_address || "").trim();
    const rawPhone = (profile.phone || "").trim();
    const rawDob = (profile.date_of_birth || "").trim();
    const rawRecordEmails = parseRecordEmails(profile, senderEmail);

    const streetExposed = fields.has("street_address");
    const phoneExposed = fields.has("phone");
    const dobExposed = fields.has("dob");
    const emailExposed = fields.has("email");

    const includeStreet = Boolean(rawStreet) && (!strict || streetExposed);
    const includePhone = Boolean(rawPhone) && (!strict || phoneExposed);
    const includeDob = Boolean(rawDob) && (!strict || dobExposed);
    const includeRecordEmails = rawRecordEmails.length > 0 && (!strict || emailExposed);

    return {
      exp,
      isConfirmed,
      strict,
      street: { raw: rawStreet, exposed: streetExposed, included: includeStreet },
      phone: { raw: rawPhone, exposed: phoneExposed, included: includePhone },
      dob: { raw: rawDob, exposed: dobExposed, included: includeDob },
      recordEmails: { raw: rawRecordEmails, exposed: emailExposed, included: includeRecordEmails },
    };
  }

  function renderOptionalFieldBadges(profile, broker, senderEmail) {
    const r = resolveOptionalIdentifiers(profile, broker, senderEmail);
    const applyState = (inputId, info) => {
      const node = $(inputId);
      if (!node) return;
      node.classList.remove("field-state-included", "field-state-nudge", "field-state-omitted");
      const hasValue = Boolean(Array.isArray(info.raw) ? info.raw.length : info.raw);
      if (!broker) {
        node.removeAttribute("data-field-state");
        node.title = "";
      } else if (info.exposed && hasValue) {
        node.classList.add("field-state-included");
        node.dataset.fieldState = "included";
        node.title = "Confirmed exposed on this broker — included in request.";
      } else if (info.exposed) {
        node.classList.add("field-state-nudge");
        node.dataset.fieldState = "nudge";
        node.title = "Confirmed exposed on this broker — add to improve match accuracy.";
      } else if (r.strict) {
        node.classList.add("field-state-omitted");
        node.dataset.fieldState = "omitted";
        node.title = "Not tagged as exposed on this broker — automatically omitted.";
      } else {
        node.classList.add("field-state-nudge");
        node.dataset.fieldState = "unconfirmed";
        node.title = "Not tagged as exposed on this broker — included because strict mode is off.";
      }
    };
    applyState("profile-street", r.street);
    applyState("profile-phone", r.phone);
    applyState("profile-dob", r.dob);
    applyState("profile-record-emails", r.recordEmails);
  }

  function getDisclosureWarnings(profile, broker, senderEmail) {
    const warnings = [];
    const r = resolveOptionalIdentifiers(profile, broker, senderEmail);
    const emailAlreadyExposed = r.isConfirmed && r.recordEmails.exposed;

    if (r.exp.status === "false_positive") {
      warnings.push("Marked False Positive — skip sending to avoid disclosing new data.");
    }
    if (!(profile.full_name || "").trim() || !(profile.email || "").trim() || !(profile.city || "").trim()) {
      warnings.push("Identity incomplete: enter your Full Name, Email, and Virginia City in Step 2 to generate a valid, personalized notice.");
    }
    if (senderEmail && profile.email && senderEmail.toLowerCase() === profile.email.toLowerCase()) {
      if (emailAlreadyExposed) {
        warnings.push("Using your primary email (already confirmed exposed). An alias still helps filter replies and detect resale.");
      } else if (r.exp.status !== "false_positive") {
        warnings.push("Using your primary email address. Enable +alias or a custom alias domain to avoid giving a broker a new identifier.");
      }
    }

    // Warn ONLY when an unconfirmed field is actually included (strict mode OFF)
    if (r.recordEmails.included && !r.recordEmails.exposed) {
      warnings.push("Record Email(s) to Delete are included even though email isn't tagged as exposed on this broker.");
    }
    if (r.street.included && !r.street.exposed) warnings.push("Street address is included; remove it unless required for verification.");
    if (r.phone.included && !r.phone.exposed) warnings.push("Phone number is included; remove it unless required for verification.");
    if (r.dob.included && !r.dob.exposed) warnings.push("Date of birth is included; remove it unless required for verification.");

    // Gentle nudge when a broker has confirmed exposed fields that haven't been filled in yet
    if (r.isConfirmed) {
      const missing = [];
      if (r.street.exposed && !r.street.raw) missing.push("Street Address");
      if (r.phone.exposed && !r.phone.raw) missing.push("Phone");
      if (r.dob.exposed && !r.dob.raw) missing.push("Date of Birth");
      if (
        r.recordEmails.exposed &&
        !r.recordEmails.raw.length &&
        senderEmail &&
        profile.email &&
        senderEmail.toLowerCase() !== profile.email.toLowerCase()
      ) {
        missing.push("Record Email(s) to Delete");
      }
      if (missing.length) {
        warnings.push(
          `Match tip: This broker exposes ${missing.join(", ")} — add ${missing.length === 1 ? "it" : "them"} in Fine-Tuning to help them locate your record.`
        );
      }
    }

    if (broker && !broker.privacy_email && (broker.opt_out_url || broker.dsar_portal_url)) {
      warnings.push("No privacy email on file — submit through the broker's web opt-out portal instead.");
    }
    return warnings;
  }

  function renderInitialNotice(profile, broker, requestType, senderEmail) {
    const name = profile.full_name.trim() || "[Your Full Name]";
    const r = resolveOptionalIdentifiers(profile, broker, senderEmail);
    const loc = [r.street.included ? r.street.raw : "", profile.city, (profile.state || "VA").toUpperCase(), profile.zip_code]
      .map((s) => (s || "").trim())
      .filter(Boolean)
      .join(", ");

    const blocks = [];
    if (requestType === "delete" || requestType === "delete_and_opt_out") {
      blocks.push(
        "1. Right to Delete (Va. Code § 59.1-577(A)(3)): Please delete all personal data you hold " +
        "that was provided by or obtained about me. If your organization obtained my personal data " +
        "from a source other than directly from me, please satisfy this request by (a) retaining a " +
        "record of this deletion request and the minimum data necessary solely to ensure my personal " +
        "data remains deleted and not using that retained data for any other purpose, or (b) opting " +
        "me out of processing my personal data for any non-exempt purpose. Please apply this " +
        "suppression against future third-party data refreshes, acquisitions, or re-ingestion so " +
        "my record is not re-added after deletion."
      );
    }
    if (requestType === "opt_out" || requestType === "delete_and_opt_out") {
      const n = requestType === "delete_and_opt_out" ? "2." : "1.";
      blocks.push(
        `${n} Right to Opt Out (Va. Code § 59.1-577(A)(5)): Please opt me out of the processing of ` +
        "my personal data for (a) targeted advertising, (b) the sale of personal data, and " +
        "(c) profiling in furtherance of decisions that produce legal or similarly significant effects concerning me."
      );
    }

    const titleMap = {
      delete: "Deletion Request",
      opt_out: "Opt-Out Request",
      delete_and_opt_out: "Deletion & Opt-Out Request",
    };

    const idLines = [
      `- Full Name: ${name}`,
      `- Contact / Request Email: ${senderEmail || "(add email)"}`,
    ];
    if (r.recordEmails.included) {
      idLines.push(`- Email(s) to Search & Delete: ${r.recordEmails.raw.join(", ")}`);
    }
    idLines.push(`- Residence: ${loc || "Virginia"}`);
    if (r.phone.included) idLines.push(`- Phone: ${r.phone.raw}`);
    if (r.dob.included) idLines.push(`- Date of Birth: ${r.dob.raw}`);
    const expForNotice = getExposure(broker.slug);
    if (expForNotice.status !== "false_positive" && expForNotice.profile_url) {
      idLines.push(`- Listing / Profile URL: ${expForNotice.profile_url}`);
    }

    const subject = `VCDPA Privacy ${titleMap[requestType]} — ${name} (Virginia Resident)`;
    const body =
      `To the Privacy Team at ${broker.name},\n\n` +
      `I am a Virginia resident submitting this authenticated consumer request directly on my own ` +
      `behalf pursuant to the Virginia Consumer Data Protection Act (VCDPA), Va. Code § 59.1-575 et seq.\n\n` +
      `Please fulfill the following request(s):\n\n` +
      blocks.join("\n\n") +
      `\n\nIdentifying details to locate my records (please do not use this information for any ` +
      `purpose other than authenticating and fulfilling this request):\n` +
      idLines.join("\n") +
      `\n\nPlease respond in writing without undue delay and within 45 days of receipt as required ` +
      `by Va. Code § 59.1-577(B)(1). If you require an extension of up to 45 additional days, please ` +
      `notify me within the initial 45-day period with the reason for the extension. If you decline ` +
      `to take action on this request, please state your reasons and provide instructions on how I ` +
      `may appeal your decision pursuant to Va. Code § 59.1-577(C).\n\n` +
      `If you hold no personal data associated with me, please confirm that in writing and do not ` +
      `add this inquiry to any marketing, enrichment, or resale database.\n\n` +
      `Sincerely,\n${name}\n${senderEmail || ""}\n`;
    return { subject, body };
  }

  function renderFollowupNotice(profile, broker, senderEmail, refId, sentDate, dueDate) {
    const name = profile.full_name.trim() || "[Your Full Name]";
    const subject = `OVERDUE: Follow-Up on VCDPA Request${refId ? ` #${refId}` : ""} — ${name}`;
    const body =
      `To the Privacy Team at ${broker.name},\n\n` +
      `On ${sentDate}, I submitted a Virginia Consumer Data Protection Act (VCDPA) request` +
      `${refId ? ` (reference #${refId})` : ""}.\n\n` +
      `Under Va. Code § 59.1-577(B)(1), your statutory response deadline was ${dueDate}. ` +
      `As of ${todayIso()}, I have not received a compliant response.\n\n` +
      `Please confirm completion of my request (or, if third-party data applies, confirm suppression ` +
      `and opt-out under § 59.1-577(A)(3)) immediately, or provide a written explanation and appeal ` +
      `instructions under § 59.1-577(C). Absent a prompt response, I intend to submit this documented ` +
      `timeline to the Office of the Attorney General of Virginia for review under Va. Code § 59.1-584.\n\n` +
      `Sincerely,\n${name}\n${senderEmail}\n`;
    return { subject, body };
  }

  function renderAppealNotice(profile, broker, senderEmail, refId, sentDate, reason) {
    const name = profile.full_name.trim() || "[Your Full Name]";
    const subject = `VCDPA Appeal (Va. Code § 59.1-577(C))${refId ? ` — Request #${refId}` : ""} — ${name}`;
    const reasonBlock = (reason || "").trim() ? `\nAdditional context / basis for appeal:\n${reason.trim()}\n` : "";
    const body =
      `To the Privacy Appeals Team at ${broker.name},\n\n` +
      `Pursuant to Va. Code § 59.1-577(C), I hereby formally appeal your refusal or failure to ` +
      `fulfill my VCDPA consumer privacy request${refId ? ` (reference #${refId})` : ""}, submitted ` +
      `directly by me on ${sentDate}.\n${reasonBlock}\n` +
      `Under Va. Code § 59.1-577(C), you must inform me in writing of any action taken or not taken ` +
      `in response to this appeal within 60 days of receipt, including a written explanation of the ` +
      `reasons for your decision. If this appeal is denied, please provide an online mechanism or ` +
      `other method by which I may contact the Virginia Attorney General to submit a complaint.\n\n` +
      `Reminder: If my personal data was obtained from a third-party source, you may fulfill the ` +
      `deletion request under § 59.1-577(A)(3) by retaining a minimal suppression record and opting ` +
      `me out of all other processing.\n\n` +
      `Sincerely,\n${name}\n${senderEmail}\n`;
    return { subject, body };
  }

  function renderAgPacket(profile, broker, reqObj) {
    const generatedAt = new Date().toISOString();
    const sentDate = reqObj.sent_at ? reqObj.sent_at.slice(0, 10) : state.requestDate;
    const dueDate = reqObj.due_date || addDaysIso(sentDate, INITIAL_DAYS);
    const events = reqObj.events || [{
      timestamp: generatedAt,
      event_type: "draft_preview",
      from_status: "",
      to_status: reqObj.status || "draft",
      note: "Preview generated client-side via vcdpa-drop.",
    }];

    const timelineMd = events.map((ev) => {
      const ts = ev.timestamp.replace("T", " ").slice(0, 16) + " UTC";
      const transition = ev.to_status ? `${ev.from_status || "new"} -> ${ev.to_status}` : ev.event_type;
      return `- **${ts}** | \`${transition}\`${ev.note ? ` — ${ev.note}` : ""}`;
    }).join("\n");

    const exp = getExposure(broker.slug);
    const exposureLines = exp.status !== "unreviewed"
      ? (
        `\n- **Exposure Triage Status:** \`${exp.status}\`` +
        (exp.discovery_source ? `\n- **Discovery Source:** ${exp.discovery_source}` : "") +
        (exp.discovered_at ? `\n- **Date Discovered:** ${exp.discovered_at}` : "") +
        (exp.exposed_fields.length ? `\n- **Exposed Field Categories:** ${exp.exposed_fields.join(", ")}` : "") +
        (exp.profile_url ? `\n- **Listing / Profile URL:** ${exp.profile_url}` : "") +
        (exp.evidence_note ? `\n- **Evidence Note:** ${exp.evidence_note}` : "")
      )
      : "";
    const parentLine = broker.parent_controller_slug
      ? `\n- **Parent Controller:** \`${broker.parent_controller_slug}\``
      : "";
    const suppressionLine = broker.suppression_portal_url
      ? `\n- **Multi-Brand Suppression Portal:** ${broker.suppression_portal_url}`
      : "";
    const portalRefLine = reqObj.portal_submission_ref
      ? `\n- **Portal Submission Reference:** ${reqObj.portal_submission_ref}`
      : "";

    const md =
      `# Virginia Attorney General VCDPA Complaint Packet\n\n` +
      `> Generated locally by \`vcdpa-drop\` on ${generatedAt.replace("T", " ").slice(0, 16)} UTC.  \n` +
      `> Submit online at: ${VA_AG_COMPLAINT_URL}\n\n` +
      `## 1. Complainant\n` +
      `- **Name:** ${profile.full_name}\n` +
      `- **Residence:** ${profile.city}, ${(profile.state || "VA").toUpperCase()} ${profile.zip_code}\n` +
      `- **Email Used for Request:** \`${reqObj.sender_email}\`\n\n` +
      `## 2. Subject Business (Controller / Data Broker)\n` +
      `- **Name:** ${broker.name}\n` +
      `- **Website:** ${broker.website || "N/A"}\n` +
      `- **Privacy Email:** ${broker.privacy_email || "N/A"}\n` +
      `- **Opt-Out / Portal URL:** ${broker.opt_out_url || broker.dsar_portal_url || "N/A"}` +
      `${suppressionLine}${parentLine}\n` +
      `- **Registry Sources:** ${(broker.sources || []).join(", ") || "N/A"}\n` +
      `- **External Registry IDs:** ${Object.keys(broker.external_ids || {}).length ? JSON.stringify(broker.external_ids) : "N/A"}${exposureLines}\n\n` +
      `## 3. Request Summary\n` +
      `- **Request Type:** \`${reqObj.request_type}\`\n` +
      `- **Current Status:** \`${reqObj.status || "draft"}\`\n` +
      `- **Channel:** \`${reqObj.channel}\`${portalRefLine}\n` +
      `- **Date Sent:** ${sentDate}\n` +
      `- **Statutory 45/90-Day Due Date:** ${dueDate} (extended: ${Boolean(reqObj.extended)})\n` +
      `- **Appeal Submitted:** ${reqObj.appeal_sent_at ? reqObj.appeal_sent_at.slice(0, 10) : "Not submitted"}\n\n` +
      `## 4. Statutory Basis\n` +
      `Under the Virginia Consumer Data Protection Act (\`Va. Code § 59.1-575 et seq.\`), Virginia ` +
      `residents have enforceable rights to delete personal data (§ 59.1-577(A)(3)), opt out of ` +
      `targeted advertising, sales, and profiling (§ 59.1-577(A)(5)), receive a response within 45 ` +
      `days (extendable once by 45 days with notice, § 59.1-577(B)(1)), and appeal refusals with a ` +
      `60-day written determination (§ 59.1-577(C)). Under \`Va. Code § 59.1-584\`, the Office of ` +
      `the Attorney General has exclusive enforcement authority (${AG_CURE_DAYS}-day cure period; ` +
      `up to $7,500 per violation).\n\n` +
      `## 5. Chronological Audit Trail\n${timelineMd}\n\n` +
      `## 6. Copy of Request\n**Subject:** ${reqObj.subject}\n\n\`\`\`text\n${reqObj.body.trim()}\n\`\`\`\n\n` +
      `## 7. Filing Checklist\n` +
      `- [ ] Attach original sent email \`.eml\` (with SMTP headers / Message-ID)\n` +
      `- [ ] Attach any broker replies, denial notices, or bounce messages\n` +
      `- [ ] Confirm VCDPA scope thresholds (100k VA residents, or 25k + >50% revenue from sales)\n` +
      `- [ ] File via ${VA_AG_COMPLAINT_URL}\n`;

    const json = JSON.stringify({
      schema_version: 1,
      generated_at: generatedAt,
      ag_complaint_url: VA_AG_COMPLAINT_URL,
      statute: "Va. Code § 59.1-575 et seq.",
      cure_period_days: AG_CURE_DAYS,
      complainant: {
        full_name: profile.full_name,
        city: profile.city,
        state: (profile.state || "VA").toUpperCase(),
        zip_code: profile.zip_code,
        sender_email: reqObj.sender_email,
      },
      broker: {
        name: broker.name,
        slug: broker.slug,
        website: broker.website,
        privacy_email: broker.privacy_email,
        opt_out_url: broker.opt_out_url,
        dsar_portal_url: broker.dsar_portal_url,
        suppression_portal_url: broker.suppression_portal_url || "",
        parent_controller_slug: broker.parent_controller_slug || "",
        sources: broker.sources,
        external_ids: broker.external_ids,
      },
      exposure: exp.status !== "unreviewed" ? exp : null,
      request: {
        id: reqObj.id || null,
        request_type: reqObj.request_type,
        status: reqObj.status || "draft",
        channel: reqObj.channel,
        portal_submission_ref: reqObj.portal_submission_ref || "",
        recipient: reqObj.recipient,
        subject: reqObj.subject,
        sent_at: reqObj.sent_at || null,
        due_date: dueDate,
        extended: Boolean(reqObj.extended),
        appeal_sent_at: reqObj.appeal_sent_at || null,
        appeal_due_date: reqObj.appeal_due_date || null,
      },
      events,
    }, null, 2);

    return { md, json };
  }

  function buildEmlString(senderName, senderEmail, recipient, subject, body, reqId, brokerSlug) {
    const crlfBody = body.replace(/\r?\n/g, "\r\n");
    const safeName = senderName.replace(/"/g, "");
    const fromHeader = safeName ? `"${safeName}" <${senderEmail}>` : senderEmail;
    const msgId = `<${Date.now()}.${Math.random().toString(36).slice(2, 10)}@vcdpa-drop.local>`;
    return [
      `From: ${fromHeader}`,
      `To: ${recipient || ""}`,
      `Subject: ${subject}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: ${msgId}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset="utf-8"`,
      `Content-Transfer-Encoding: 8bit`,
      `X-VCDPA-Drop-Request-ID: ${reqId || "preview"}`,
      `X-VCDPA-Drop-Broker: ${brokerSlug || ""}`,
      "",
      crlfBody,
    ].join("\r\n");
  }

  function buildMailtoUrl(recipient, subject, body) {
    if (!recipient) return "";
    return `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  function triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
      return true;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      showToast(ok ? successMsg : "Could not copy — select text in preview manually.", !ok);
      return ok;
    }
  }

  // ── Rendering: Generator ────────────────────────────────────────────

  function syncGeneratorVisibility() {
    const hasBrokers = state.brokers.length > 0;
    $("empty-import-hero").classList.toggle("hidden", hasBrokers);
    $("generator-workspace").classList.toggle("hidden", !hasBrokers);
    const loadedCard = $("imports-loaded-card");
    if (loadedCard) loadedCard.classList.toggle("hidden", !hasBrokers);
    const genEmpty = $("generator-empty-note");
    if (genEmpty) genEmpty.classList.toggle("hidden", hasBrokers);
    $("hb638-banner").classList.toggle("civic-slim", hasBrokers);
    if (hasBrokers) {
      try {
        if (localStorage.getItem(STORAGE_KEYS.overviewOpen) === null) {
          $("overview-banner").open = false;
        }
      } catch { /* ignore */ }
    }
  }

  function renderBrokerSelector() {
    syncGeneratorVisibility();
    const list = filteredBrokers();
    renderFilterCounts();

    const countBadge = $("directory-count-badge");
    if (countBadge) countBadge.textContent = String(state.brokers.length);
    const importsBadge = $("imports-count-badge");
    if (importsBadge) importsBadge.textContent = String((state.importHistory || []).length);
    const sel = $("broker-select");
    sel.innerHTML = "";
    if (!list.length) {
      sel.appendChild(el("option", { value: "", text: "No matching brokers — import CSV/JSON below" }));
    } else {
      const groups = [
        { label: "Not Started", items: [] },
        { label: "Draft", items: [] },
        { label: "In Progress", items: [] },
        { label: "Completed", items: [] },
      ];
      list.forEach((b) => {
        const req = getLatestRequestForBroker(b.slug);
        if (!req) groups[0].items.push({ broker: b, req });
        else if (req.status === "draft") groups[1].items.push({ broker: b, req });
        else if (["fulfilled", "suppressed", "not_found", "withdrawn"].includes(req.status)) groups[3].items.push({ broker: b, req });
        else groups[2].items.push({ broker: b, req });
      });

      const activeGroups = groups.filter((g) => g.items.length > 0);
      activeGroups.forEach((group) => {
        group.items.sort((a, b) => a.broker.name.localeCompare(b.broker.name, undefined, { sensitivity: "base", numeric: true }));
      });
      if (!list.some((b) => b.slug === state.selectedBrokerSlug)) {
        state.selectedBrokerSlug = activeGroups[0].items[0].broker.slug;
      }
      activeGroups.forEach((group) => {
        const container = activeGroups.length > 1
          ? el("optgroup", { label: `${group.label} (${group.items.length})` })
          : sel;
        group.items.forEach(({ broker: b, req }) => {
          const tag = b.intake_method === "email_and_web_form" ? "Email + Portal"
            : b.intake_method === "email" ? "Email"
            : b.intake_method === "web_form" ? "Portal"
            : "Manual";
          const reqTag = formatOptionTrackerTag(req);
          const opt = el("option", { value: b.slug, text: `${b.name} — ${tag}${reqTag ? ` [${reqTag}]` : ""}` });
          if (b.slug === state.selectedBrokerSlug) opt.selected = true;
          container.appendChild(opt);
        });
        if (container !== sel) sel.appendChild(container);
      });
    }

    renderSelectedBrokerCard();
    renderBatchList(list);
  }

  function loadDemoBrokers() {
    state.brokers = DEMO_BROKERS.map((b) => ({
      ...b,
      sources: [...b.sources],
      external_ids: { ...b.external_ids },
      disclosures: { ...b.disclosures },
    }));
    state.selectedBrokerSlug = "";
    persistBrokers();
    renderBrokerSelector();
    updateLivePreview();
    if (state.activeView === "imports") switchView("generator");
    showToast("Loaded 6 synthetic demo brokers.");
  }

  function renderSelectedBrokerCard() {
    const box = $("selected-broker-card");
    box.innerHTML = "";
    const b = getSelectedBroker();
    if (!b) {
      box.appendChild(el("div", { class: "muted-xs", text: "No brokers imported yet. Drop a CA CPPA CSV or paste an exposure report below." }));
      $("triage-panel").classList.add("hidden");
      $("import-details").open = true;
      return;
    }

    const exp = getExposure(b.slug);
    const badges = [];
    if (exp.status === "confirmed") badges.push(el("span", { class: "badge badge-emerald", text: "confirmed exposure" }));
    else if (exp.status === "false_positive") badges.push(el("span", { class: "badge badge-red", text: "false positive" }));
    (b.sources || []).forEach((s) => badges.push(el("span", { class: "badge badge-blue", text: s })));
    if (String(b.disclosures?.collects_geolocation || "").toLowerCase() === "yes") {
      badges.push(el("span", { class: "badge badge-amber", text: "geolocation" }));
    }
    if (String(b.disclosures?.sells_to_ai_developers || "").toLowerCase() === "yes") {
      badges.push(el("span", { class: "badge badge-amber", text: "sells to AI" }));
    }
    const isDual = Boolean(b.privacy_email && (b.suppression_portal_url || b.opt_out_url || b.dsar_portal_url));
    if (isDual) {
      badges.push(el("span", { class: "badge badge-emerald", text: "Recommended: Email First" }));
    }

    box.appendChild(el("div", { class: "broker-summary-top" }, [
      el("span", { class: "broker-summary-name", text: b.name }),
      el("span", { class: "badge", text: (b.intake_method || "manual").replace(/_/g, " ") }),
    ]));
    const contactRows = [];
    if (b.website) {
      contactRows.push(el("div", { class: "broker-meta-row" }, [
        el("span", { class: "broker-meta-key", text: "Website" }),
        el("a", { href: b.website, target: "_blank", rel: "noopener noreferrer", class: "broker-link", text: `${b.website} ↗` }),
      ]));
    }
    if (b.privacy_email) {
      contactRows.push(el("div", { class: "broker-meta-row" }, [
        el("span", { class: "broker-meta-key", text: "Email" }),
        el("a", { href: `mailto:${encodeURIComponent(b.privacy_email)}`, target: "_blank", rel: "noopener noreferrer", class: "broker-link", text: b.privacy_email }),
      ]));
    }
    const portalLabel = b.suppression_portal_url ? "Suppression" : (b.opt_out_url ? "Portal" : (b.dsar_portal_url ? "DSAR" : ""));
    const portalHref = b.suppression_portal_url || b.opt_out_url || b.dsar_portal_url;
    if (portalHref) {
      contactRows.push(el("div", { class: "broker-meta-row" }, [
        el("span", { class: "broker-meta-key", text: portalLabel }),
        el("a", { href: portalHref, target: "_blank", rel: "noopener noreferrer", class: "broker-link", text: `${portalHref} ↗` }),
      ]));
    }
    if (exp.status !== "false_positive" && exp.profile_url) {
      contactRows.push(el("div", { class: "broker-meta-row" }, [
        el("span", { class: "broker-meta-key", text: "Listing" }),
        el("a", { href: exp.profile_url, target: "_blank", rel: "noopener noreferrer", class: "broker-link", text: `${exp.profile_url} ↗` }),
      ]));
    }
    if (!b.privacy_email && !portalHref && b.mailing_address) {
      contactRows.push(el("div", { class: "broker-meta-row" }, [
        el("span", { class: "broker-meta-key", text: "Mail" }),
        el("span", { class: "broker-meta-val", text: b.mailing_address }),
      ]));
    }
    if (contactRows.length) {
      box.appendChild(el("div", { class: "broker-meta-rows" }, contactRows));
    }
    if (badges.length) box.appendChild(el("div", { class: "mt-sm" }, badges));
    if (isDual) {
      box.appendChild(el("div", {
        class: "channel-rec-note",
        text: "Email creates a timestamped .eml paper trail for VA AG escalation with zero CAPTCHAs. Use the Web Portal if they ask for form verification.",
      }));
    }

    const trackedReq = getLatestRequestForBroker(b.slug);
    if (trackedReq) {
      const overdue = isRequestOverdue(trackedReq);
      const tone = overdue || trackedReq.status === "denied" || trackedReq.status === "ag_complaint_filed"
        ? "status-danger"
        : (trackedReq.status === "fulfilled" || trackedReq.status === "suppressed" || trackedReq.status === "not_found")
          ? "status-ok"
          : (trackedReq.status === "extended_45d" || trackedReq.status === "awaiting_verification" || trackedReq.status === "appealed")
            ? "status-warn"
            : trackedReq.status === "draft"
              ? "status-draft"
              : "";
      const dueStr = trackedReq.due_date || trackedReq.appeal_due_date ? ` • Due ${formatDeadline(trackedReq)}` : "";
      const refStr = trackedReq.portal_submission_ref ? ` • Ref: ${trackedReq.portal_submission_ref}` : "";
      box.appendChild(el("div", { class: `broker-tracker-status${tone ? ` ${tone}` : ""}`, role: "status" }, [
        el("span", { class: "broker-tracker-meta" }, [
          el("span", { class: computeStatusBadgeClass(trackedReq.status, overdue), text: trackedReq.status.replace(/_/g, " ") }),
          el("span", { text: `Request #${trackedReq.id}${dueStr}${refStr}` }),
        ]),
        el("button", {
          class: "btn btn-outline btn-xs",
          type: "button",
          text: "Manage Request →",
          onclick: () => openRequestModal(trackedReq.id),
        }),
      ]));
    }

    if (b.parent_controller_slug) {
      const parent = state.brokers.find((x) => x.slug === b.parent_controller_slug);
      box.appendChild(el("div", { class: "parent-callout" }, [
        el("span", { text: `White-label / child brand → Parent: ${parent ? parent.name : b.parent_controller_slug}` }),
        parent ? el("button", {
          class: "btn btn-secondary btn-xs",
          type: "button",
          text: "Jump to Parent",
          onclick: () => {
            state.selectedBrokerSlug = parent.slug;
            renderBrokerSelector();
            updateLivePreview();
          },
        }) : null,
      ]));
    } else {
      const children = state.brokers.filter((x) => x.parent_controller_slug === b.slug);
      if (children.length) {
        box.appendChild(el("div", {
          class: "child-links",
          text: `Parent controller covering ${children.length} linked brand(s): ${children.map((c) => c.name).join(", ")}`,
        }));
      }
    }

    const sibMatches = getSiblingMatches(b);
    if (sibMatches.length) {
      const fam = getBrokerFamilyGroup(b);
      const famLabel = fam ? fam.label : "Shared opt-out family";
      const previewNames = sibMatches.slice(0, 4).map((m) => m.broker.name).join(", ");
      const extra = sibMatches.length > 4 ? ` (+${sibMatches.length - 4} more)` : "";
      const hasHigh = sibMatches.some((m) => m.confidence === "high");
      const confTag = hasHigh ? "High confidence" : "Medium confidence — verify";
      box.appendChild(el("div", {
        class: "child-links",
        text: `${famLabel} (${sibMatches.length} sibling(s), ${confTag}): ${previewNames}${extra}`,
      }));

      const trackedSibs = sibMatches
        .map((m) => ({ match: m, req: getLatestRequestForBroker(m.broker.slug) }))
        .filter((x) => Boolean(x.req));
      if (trackedSibs.length) {
        const sibSummary = trackedSibs
          .slice(0, 3)
          .map((x) => `${x.match.broker.name} (${x.req.status.replace(/_/g, " ")})`)
          .join(", ");
        const sibExtra = trackedSibs.length > 3 ? ` (+${trackedSibs.length - 3} more)` : "";
        const callout = el("div", { class: "family-status-callout" }, [
          el("div", {}, [
            el("strong", { text: `${b.name} is part of ${famLabel}. ` }),
            el("span", { text: `You already have ${trackedSibs.length} tracked request(s) in this group: ${sibSummary}${sibExtra}.` }),
          ]),
        ]);
        const actions = el("div", { class: "family-status-actions" });
        if (!trackedReq) {
          const lead = trackedSibs[0];
          const targetStatus = lead.req.status === "draft" ? "sent" : lead.req.status;
          actions.appendChild(el("button", {
            type: "button",
            class: "btn btn-outline btn-xs",
            text: `Sync "${targetStatus.replace(/_/g, " ")}" from ${lead.match.broker.name}`,
            onclick: () => {
              const now = new Date().toISOString();
              const senderEmail = buildSenderEmail(state.profile, b);
              const rendered = renderInitialNotice(state.profile, b, state.requestType, senderEmail);
              const syncedReq = {
                id: nextRequestId(),
                broker_slug: b.slug,
                broker_name: b.name,
                broker_snapshot: { ...b },
                request_type: state.requestType,
                status: "draft",
                channel: lead.req.channel || "web_form",
                portal_submission_ref: lead.req.portal_submission_ref || "",
                sender_email: senderEmail,
                recipient: b.privacy_email || "",
                subject: rendered.subject,
                body: rendered.body,
                created_at: now,
                sent_at: lead.req.sent_at || null,
                due_date: lead.req.due_date || null,
                extended: Boolean(lead.req.extended),
                appeal_sent_at: lead.req.appeal_sent_at || null,
                appeal_due_date: lead.req.appeal_due_date || null,
                events: [{
                  timestamp: now,
                  event_type: "created",
                  from_status: "",
                  to_status: "draft",
                  note: `Synced from ${famLabel} (${lead.match.broker.name})`,
                }],
              };
              if (targetStatus !== "draft") {
                applySingleTransition(syncedReq, targetStatus, `Synced from ${famLabel} (${lead.match.broker.name})`);
              }
              state.requests.unshift(syncedReq);
              persistRequests();
              renderBrokerSelector();
              updateLivePreview();
              renderTracker();
              showToast(`Synced ${b.name} as ${targetStatus.replace(/_/g, " ")} from ${lead.match.broker.name}.`);
            },
          }));
        }
        actions.appendChild(el("button", {
          type: "button",
          class: "link-btn",
          text: "View Group in Tracker →",
          onclick: () => switchView("tracker"),
        }));
        callout.appendChild(actions);
        box.appendChild(callout);
      }
    }

    renderTriagePanel(b);
  }

  function renderTriagePanel(broker) {
    const panel = $("triage-panel");
    panel.classList.remove("hidden");
    const exp = getExposure(broker.slug);
    document.querySelectorAll("#triage-status-group .triage-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.triage === exp.status);
    });
    const showDetails = exp.status === "confirmed";
    $("triage-details-fields").classList.toggle("hidden", !showDetails);
    $("triage-profile-url-row").classList.toggle("hidden", exp.status === "false_positive");
    const urlInput = $("triage-profile-url");
    if (document.activeElement !== urlInput) {
      urlInput.value = exp.profile_url || "";
    }
    const urlOpen = $("triage-profile-url-open");
    if (exp.profile_url) {
      urlOpen.href = exp.profile_url;
      urlOpen.classList.remove("hidden");
    } else {
      urlOpen.href = "#";
      urlOpen.classList.add("hidden");
    }
    document.querySelectorAll("#exposed-field-tags .tag-btn").forEach((btn) => {
      btn.classList.toggle("active", (exp.exposed_fields || []).includes(btn.dataset.field));
    });
    $("triage-evidence-note").value = exp.evidence_note || "";
  }

  function renderBatchList(list) {
    const container = $("batch-broker-list");
    container.innerHTML = "";
    if (!list.length) {
      container.appendChild(el("div", { class: "batch-item muted-xs", text: "No brokers match current filter." }));
    } else {
      list.forEach((b) => {
        const exp = getExposure(b.slug);
        const trackedReq = getLatestRequestForBroker(b.slug);
        const cb = el("input", {
          type: "checkbox",
          onchange: (e) => {
            if (e.target.checked) state.batchSelected.add(b.slug);
            else state.batchSelected.delete(b.slug);
            $("batch-selected-label").textContent = `${state.batchSelected.size} selected`;
          },
        });
        cb.checked = state.batchSelected.has(b.slug);
        const badgeText = trackedReq
          ? trackedReq.status.replace(/_/g, " ")
          : exp.status === "false_positive"
            ? "false positive"
            : exp.status === "confirmed"
              ? "confirmed"
              : b.intake_method.replace(/_/g, " ");
        const badgeCls = trackedReq
          ? computeStatusBadgeClass(trackedReq.status, isRequestOverdue(trackedReq))
          : exp.status === "false_positive"
            ? "badge badge-red"
            : exp.status === "confirmed"
              ? "badge badge-emerald"
              : "badge";
        container.appendChild(
          el("label", { class: "batch-item" }, [
            el("span", { class: "check-label" }, [cb, el("span", { text: b.name })]),
            el("span", { class: badgeCls, text: badgeText }),
          ])
        );
      });
    }
    $("batch-selected-label").textContent = `${state.batchSelected.size} selected`;
  }

  function getCurrentPreviewBundle() {
    const broker = getSelectedBroker();
    if (!broker) return null;
    const p = state.profile;
    const senderEmail = buildSenderEmail(p, broker);
    const channel = broker.privacy_email ? "email" : (broker.opt_out_url || broker.dsar_portal_url ? "web_form" : "manual");
    const sentDate = state.requestDate || todayIso();
    const initialDue = addDaysIso(sentDate, INITIAL_DAYS);
    const appealDue = addDaysIso(sentDate, APPEAL_DAYS);

    const initial = renderInitialNotice(p, broker, state.requestType, senderEmail);
    let subject = initial.subject;
    let body = initial.body;
    let badgeText = `DUE ${initialDue} • ${INITIAL_DAYS} DAYS`;
    let badgeClass = "mono-badge";

    if (state.noticeMode === "followup") {
      const f = renderFollowupNotice(p, broker, senderEmail, "", sentDate, initialDue);
      subject = f.subject;
      body = f.body;
      badgeText = `OVERDUE FOLLOW-UP • § 59.1-584`;
      badgeClass = "mono-badge danger";
    } else if (state.noticeMode === "appeal") {
      const a = renderAppealNotice(p, broker, senderEmail, "", sentDate, $("appeal-reason").value);
      subject = a.subject;
      body = a.body;
      badgeText = `APPEAL DUE ${appealDue} • ${APPEAL_DAYS} DAYS`;
      badgeClass = "mono-badge warn";
    } else if (state.noticeMode === "ag_packet") {
      badgeText = `VA AG PACKET • ${AG_CURE_DAYS}D CURE`;
      badgeClass = "mono-badge danger";
    }

    const packet = renderAgPacket(p, broker, {
      request_type: state.requestType,
      status: state.noticeMode === "appeal" ? "appealed" : (state.noticeMode === "followup" ? "overdue" : "draft"),
      channel,
      portal_submission_ref: ($("portal-submission-ref").value || "").trim(),
      sender_email: senderEmail,
      recipient: broker.privacy_email || "",
      subject,
      body,
      sent_at: `${sentDate}T12:00:00Z`,
      due_date: initialDue,
      extended: false,
    });

    const previewText = state.noticeMode === "ag_packet"
      ? (state.exportFormat === "json" ? packet.json : packet.md)
      : body;

    return {
      broker,
      senderEmail,
      channel,
      subject,
      body,
      previewText,
      packet,
      sentDate,
      dueDate: state.noticeMode === "appeal" ? appealDue : initialDue,
      badgeText,
      badgeClass,
      warnings: getDisclosureWarnings(p, broker, senderEmail),
    };
  }

  function syncExportFormatUi() {
    const isAg = state.exportFormat === "md" || state.exportFormat === "json";
    document.querySelectorAll("#export-kind-group .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", (btn.dataset.exportKind === "ag") === isAg);
    });
    $("ag-subformat-row").classList.toggle("hidden", !isAg);
    if (isAg) {
      const radio = document.querySelector(`input[name="agFormat"][value="${state.exportFormat}"]`);
      if (radio) radio.checked = true;
    }
  }

  let lastNotesSlug = "";

  function renderPortalWorkflow(bundle, portalUrl) {
    const panel = $("portal-workflow-panel");
    const chipsBox = $("portal-quick-copy-chips");
    const strictNote = $("portal-strict-note");
    if (!bundle || !portalUrl) {
      panel.classList.add("hidden");
      chipsBox.innerHTML = "";
      strictNote.classList.add("hidden");
      return;
    }

    const sibMatches = getSiblingMatches(bundle.broker).filter((m) => !getLatestRequestForBroker(m.broker.slug));
    const cascadeLabel = $("portal-cascade-label");
    if (cascadeLabel) {
      if (sibMatches.length) {
        const names = sibMatches.slice(0, 3).map((m) => m.broker.name).join(", ");
        const extra = sibMatches.length > 3 ? ` (+${sibMatches.length - 3} more)` : "";
        const hasHigh = sibMatches.some((m) => m.confidence === "high");
        const confNote = hasHigh ? "high confidence" : "medium confidence — verify";
        $("portal-cascade-siblings").checked = hasHigh;
        $("portal-cascade-text").textContent = `Also mark ${sibMatches.length} shared-form sibling(s) Sent (${confNote}): ${names}${extra}`;
        cascadeLabel.classList.remove("hidden");
      } else {
        cascadeLabel.classList.add("hidden");
      }
    }

    const p = state.profile;
    const r = resolveOptionalIdentifiers(p, bundle.broker, bundle.senderEmail);
    const items = [];
    const name = (p.full_name || "").trim();
    const city = (p.city || "").trim();
    const st = (p.state || "VA").trim().toUpperCase();
    const zip = (p.zip_code || "").trim();

    if (name) items.push({ label: "Name", value: name });
    if (bundle.senderEmail) items.push({ label: "Email", value: bundle.senderEmail });
    if (city) items.push({ label: "City", value: city });
    if (city) items.push({ label: "Location", value: [city, st, zip].filter(Boolean).join(", ") });
    if (zip) items.push({ label: "ZIP", value: zip });
    if (r.street.included) items.push({ label: "Street", value: r.street.raw });
    if (r.phone.included) items.push({ label: "Phone", value: r.phone.raw });
    if (r.dob.included) items.push({ label: "DOB", value: r.dob.raw });
    if (r.recordEmails.included) items.push({ label: "Record Email(s)", value: r.recordEmails.raw.join(", ") });
    if (r.exp.status !== "false_positive" && r.exp.profile_url) {
      items.push({ label: "Profile URL", value: r.exp.profile_url });
    }

    chipsBox.innerHTML = "";
    if (!items.length) {
      chipsBox.appendChild(el("span", { class: "muted-xs", text: "Fill Step 2 identity fields to unlock one-click copy chips." }));
    } else {
      items.forEach(({ label, value }, idx) => {
        const keyBadge = idx < 9 ? el("span", { class: "copy-chip-key", text: String(idx + 1) }) : null;
        const chip = el("button", {
          type: "button",
          class: "copy-chip",
          title: `Copy ${label}: ${value}${idx < 9 ? ` (shortcut: ${idx + 1})` : ""}`,
          "data-copy-label": label,
          onclick: async () => {
            const ok = await copyText(value, `${label} copied to clipboard.`);
            if (ok) {
              chip.classList.add("copied");
              const valSpan = chip.querySelector(".copy-chip-val");
              if (valSpan) valSpan.textContent = "✓ Copied";
              setTimeout(() => {
                chip.classList.remove("copied");
                if (valSpan) valSpan.textContent = value;
              }, 1200);
            }
          },
        }, [
          keyBadge,
          el("span", { class: "copy-chip-label", text: label }),
          el("span", { class: "copy-chip-val", text: value }),
        ]);
        chipsBox.appendChild(chip);
      });
    }

    const omittedCount = [r.street, r.phone, r.dob, r.recordEmails].filter((f) => {
      const hasVal = Array.isArray(f.raw) ? f.raw.length > 0 : Boolean(f.raw);
      return hasVal && !f.included;
    }).length;
    if (omittedCount > 0) {
      strictNote.textContent = `Strict mode hid ${omittedCount} unconfirmed field${omittedCount === 1 ? "" : "s"}`;
      strictNote.classList.remove("hidden");
    } else {
      strictNote.classList.add("hidden");
    }

    const fineRef = $("portal-submission-ref").value;
    const inlineRef = $("portal-inline-ref");
    if (document.activeElement !== inlineRef && inlineRef.value !== fineRef) {
      inlineRef.value = fineRef;
    }

    panel.classList.remove("hidden");
  }

  function renderBrokerNotes(broker, portalUrl) {
    const box = $("broker-notes-box");
    const content = $("broker-notes-content");
    const notes = broker ? String(broker.notes || "").trim() : "";
    if (!notes) {
      box.classList.add("hidden");
      content.textContent = "";
      lastNotesSlug = broker ? broker.slug : "";
      return;
    }
    content.textContent = notes;
    box.classList.remove("hidden");
    if (broker.slug !== lastNotesSlug) {
      box.open = Boolean(!broker.privacy_email && portalUrl);
      lastNotesSlug = broker.slug;
    }
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  const COPY_ICON_D = "M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3";
  const CHECK_ICON_D = "M5 13l4 4L19 7";

  function makeSvgIcon(pathD, size = 14) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    p.setAttribute("stroke-width", "2");
    p.setAttribute("d", pathD);
    svg.appendChild(p);
    return svg;
  }

  function flashCopyIcon(btn, ok) {
    if (!ok) return;
    btn.classList.add("copied");
    btn.replaceChildren(makeSvgIcon(CHECK_ICON_D));
    setTimeout(() => {
      btn.classList.remove("copied");
      btn.replaceChildren(makeSvgIcon(COPY_ICON_D));
    }, 1200);
  }

  function isIdentityReady() {
    const p = state.profile;
    return Boolean(
      (p.full_name || "").trim() &&
      (p.email || "").trim() &&
      (p.city || "").trim() &&
      (p.state || "VA").trim().toUpperCase() === "VA"
    );
  }

  function syncIdentityCollapseUi() {
    const ready = isIdentityReady();
    const collapsed = ready && state.identityCollapsed;
    $("identity-form-body").classList.toggle("hidden", collapsed);
    $("identity-summary-pill").classList.toggle("hidden", !collapsed);
    $("identity-collapse-btn").classList.toggle("hidden", !ready || collapsed);
    if (collapsed) {
      const p = state.profile;
      const aliasLabels = { plus: "+alias", domain: "Domain", override: "Masked", primary: "Primary" };
      const aliasText = aliasLabels[p.alias_mode || "plus"] || "+alias";
      const strictText = p.strict_optional_fields !== false ? "Strict ON" : "Strict OFF";
      $("identity-summary-name").textContent = p.full_name.trim();
      $("identity-summary-meta").textContent = `${p.city.trim()}, ${(p.state || "VA").trim().toUpperCase()} • ${aliasText} • ${strictText}`;
    }
  }

  function updateLivePreview() {
    const isVa = (state.profile.state || "VA").trim().toUpperCase() === "VA";
    $("va-state-warning").classList.toggle("hidden", isVa);
    $("request-type-field").classList.toggle("hidden", state.noticeMode === "followup" || state.noticeMode === "appeal");
    syncIdentityCollapseUi();

    const bundle = getCurrentPreviewBundle();
    renderAliasRecommendation(bundle ? bundle.broker : null);
    renderOptionalFieldBadges(state.profile, bundle ? bundle.broker : null, bundle ? bundle.senderEmail : "");
    const exportActions = $("export-actions");
    if (!bundle) {
      $("sender-preview-text").textContent = buildSenderEmail(state.profile, null) || "—";
      $("deadline-badge").textContent = "IMPORT BROKERS TO START";
      $("deadline-badge").className = "mono-badge";
      $("step3-channel-tabs").classList.add("hidden");
      $("preview-meta").innerHTML = "";
      $("preview-meta").classList.add("hidden");
      $("preview-body-toolbar").classList.add("hidden");
      renderPortalWorkflow(null, "");
      renderBrokerNotes(null, "");
      $("manual-lookup-banner").classList.add("hidden");
      $("disclosure-warnings").classList.add("hidden");
      $("preview-empty-state").classList.remove("hidden");
      $("live-preview-output").classList.add("hidden");
      $("live-preview-output").textContent = "";
      exportActions.classList.remove("portal-only-mode");
      const mailtoBtn = $("mailto-btn");
      mailtoBtn.classList.remove("hidden");
      mailtoBtn.href = "#";
      mailtoBtn.setAttribute("aria-disabled", "true");
      mailtoBtn.style.pointerEvents = "none";
      mailtoBtn.style.opacity = "0.5";
      $("copy-btn").disabled = true;
      $("download-btn").disabled = true;
      $("save-tracker-btn").disabled = true;
      $("portal-link-btn").classList.add("hidden");
      $("va-ag-link-btn").classList.add("hidden");
      return;
    }

    $("preview-empty-state").classList.add("hidden");
    $("live-preview-output").classList.remove("hidden");
    $("preview-body-toolbar").classList.remove("hidden");
    $("copy-btn").disabled = false;
    $("download-btn").disabled = false;
    $("save-tracker-btn").disabled = false;

    $("sender-preview-text").textContent = bundle.senderEmail || "(enter your email)";
    const badge = $("deadline-badge");
    badge.textContent = bundle.badgeText;
    badge.className = bundle.badgeClass;

    const meta = $("preview-meta");
    meta.innerHTML = "";
    const makeCopyBtn = (label, copyValue) => {
      if (!copyValue) return el("span", {});
      const btn = el("button", {
        type: "button",
        class: "meta-copy-btn",
        title: `Copy ${label}`,
        "aria-label": `Copy ${label}`,
        "data-meta-copy": label.toLowerCase(),
        onclick: async () => {
          const ok = await copyText(copyValue, `${label} copied to clipboard.`);
          flashCopyIcon(btn, ok);
        },
      }, [makeSvgIcon(COPY_ICON_D)]);
      return btn;
    };
    meta.appendChild(el("div", { class: "meta-row" }, [
      el("span", { class: "meta-key", text: "To" }),
      el("span", { class: "meta-val", text: bundle.broker.privacy_email || "(web portal / manual — no email on file)" }),
      makeCopyBtn("To", bundle.broker.privacy_email || ""),
    ]));
    meta.appendChild(el("div", { class: "meta-row" }, [
      el("span", { class: "meta-key", text: "From" }),
      el("span", { class: "meta-val", text: `${state.profile.full_name || "Consumer"} <${bundle.senderEmail || ""}>` }),
      makeCopyBtn("From", bundle.senderEmail || ""),
    ]));
    meta.appendChild(el("div", { class: "meta-row" }, [
      el("span", { class: "meta-key", text: "Subject" }),
      el("span", { class: "meta-val", text: bundle.subject }),
      makeCopyBtn("Subject", bundle.subject),
    ]));
    const bodyLabel = state.noticeMode === "ag_packet"
      ? (state.exportFormat === "json" ? "AG Complaint Packet (JSON)" : "AG Complaint Packet (Markdown)")
      : "Message Body";
    const bodyToolbarLabel = $("preview-body-toolbar").querySelector(".preview-body-label");
    if (bodyToolbarLabel) bodyToolbarLabel.textContent = bodyLabel;

    const portalUrl = bundle.broker.suppression_portal_url || bundle.broker.opt_out_url || bundle.broker.dsar_portal_url;
    const hasEmail = Boolean(bundle.broker.privacy_email);
    const hasPortal = Boolean(portalUrl);
    const isDualChannel = hasEmail && hasPortal && state.noticeMode !== "ag_packet";

    const channelTabs = $("step3-channel-tabs");
    channelTabs.classList.toggle("hidden", !isDualChannel);
    if (isDualChannel) {
      channelTabs.querySelectorAll(".seg-btn").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.channelTab === state.step3ChannelTab);
      });
    }

    const showPortalPanel = hasPortal && state.noticeMode !== "ag_packet" && (!hasEmail || state.step3ChannelTab === "portal");
    const showPreviewMeta = state.noticeMode === "ag_packet" || !hasPortal || (hasEmail && state.step3ChannelTab === "email");
    $("preview-meta").classList.toggle("hidden", !showPreviewMeta);

    renderPortalWorkflow(bundle, showPortalPanel ? portalUrl : "");
    renderBrokerNotes(bundle.broker, portalUrl);

    const isManualOnly = !bundle.broker.privacy_email && !portalUrl;
    const manualBanner = $("manual-lookup-banner");
    manualBanner.innerHTML = "";
    if (isManualOnly) {
      const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(`${bundle.broker.name} privacy opt out delete request`)}`;
      const actions = [];
      if (bundle.broker.website) {
        actions.push(el("a", {
          class: "btn btn-outline btn-xs",
          href: bundle.broker.website,
          target: "_blank",
          rel: "noopener noreferrer",
          text: "Visit Website ↗",
        }));
      }
      actions.push(el("a", {
        class: "btn btn-outline btn-xs",
        href: searchUrl,
        target: "_blank",
        rel: "noopener noreferrer",
        text: "Search Opt-Out ↗",
      }));
      if (bundle.broker.mailing_address) {
        actions.push(el("button", {
          class: "btn btn-outline btn-xs",
          type: "button",
          text: "Copy Mailing Address",
          onclick: () => copyText(bundle.broker.mailing_address, "Mailing address copied."),
        }));
      }
      actions.push(el("button", {
        class: "btn btn-secondary btn-xs",
        type: "button",
        text: "Import Registry to Enrich",
        onclick: () => {
          switchView("imports");
          $("import-details").scrollIntoView({ behavior: "smooth", block: "center" });
        },
      }));

      manualBanner.appendChild(el("div", { class: "manual-banner-head", text: "No Email or Opt-Out Portal on File" }));
      manualBanner.appendChild(el("p", {
        text: "Exposure scans intentionally leave unverified contact emails/URLs blank so LLMs don't invent them. Also import Optery Directory JSON (best people-search & email coverage), markramm JSON, or CA CPPA CSV to fill in verified contact details automatically — or copy/print this notice for postal mail.",
      }));
      if (bundle.broker.mailing_address) {
        manualBanner.appendChild(el("div", { class: "manual-address", text: `Mailing Address: ${bundle.broker.mailing_address}` }));
      }
      manualBanner.appendChild(el("div", { class: "manual-banner-actions" }, actions));
      manualBanner.classList.remove("hidden");
    } else {
      manualBanner.classList.add("hidden");
    }

    const warnBox = $("disclosure-warnings");
    warnBox.innerHTML = "";
    if (bundle.warnings.length) {
      warnBox.appendChild(el("strong", { text: "Disclosure-paradox & intake notes:" }));
      warnBox.appendChild(el("ul", {}, bundle.warnings.map((w) => el("li", { text: w }))));
      warnBox.classList.remove("hidden");
    } else {
      warnBox.classList.add("hidden");
    }

    $("live-preview-output").textContent = bundle.previewText;

    const mailtoBtn = $("mailto-btn");
    const portalBtn = $("portal-link-btn");
    const isPortalOnly = !bundle.broker.privacy_email && Boolean(portalUrl);
    exportActions.classList.toggle("portal-only-mode", isPortalOnly);

    if (bundle.broker.privacy_email) {
      mailtoBtn.classList.remove("hidden");
      mailtoBtn.href = buildMailtoUrl(bundle.broker.privacy_email, bundle.subject, bundle.body);
      mailtoBtn.removeAttribute("aria-disabled");
      mailtoBtn.style.pointerEvents = "";
      mailtoBtn.style.opacity = "";
    } else if (isPortalOnly) {
      mailtoBtn.classList.add("hidden");
      mailtoBtn.href = "#";
      mailtoBtn.setAttribute("aria-disabled", "true");
    } else {
      mailtoBtn.classList.remove("hidden");
      mailtoBtn.href = "#";
      mailtoBtn.setAttribute("aria-disabled", "true");
      mailtoBtn.style.pointerEvents = "none";
      mailtoBtn.style.opacity = "0.5";
    }

    if (portalUrl) {
      portalBtn.href = portalUrl;
      portalBtn.textContent = bundle.broker.suppression_portal_url ? "Open Suppression Center Portal ↗" : "Open Broker Opt-Out Portal ↗";
      portalBtn.className = isPortalOnly ? "btn btn-primary btn-full" : "btn btn-subtle btn-sm btn-full";
    } else {
      portalBtn.classList.add("hidden");
    }

    const showAgLink = state.noticeMode === "ag_packet" || state.exportFormat === "md" || state.exportFormat === "json";
    $("va-ag-link-btn").classList.toggle("hidden", !showAgLink);
    $("mailmerge-callout").classList.toggle("hidden", showAgLink);

    syncExportFormatUi();
    const dlLabels = {
      eml: "Download Email (.eml)",
      md: "Download Complaint (.md)",
      json: "Download Complaint (.json)",
    };
    $("download-label").textContent = dlLabels[state.exportFormat] || "Download";
    const hints = {
      eml: "Archive-ready email file (.eml) with SMTP headers for your Initial, Overdue, or Appeal notice.",
      md: "Human-readable Virginia Attorney General complaint packet (Markdown) ready to review or attach on oag.state.va.us.",
      json: "Structured Virginia Attorney General complaint packet (JSON) with full broker provenance and audit trail.",
    };
    $("export-format-hint").textContent = hints[state.exportFormat] || "";
  }

  // ── Rendering: Local Tracker ────────────────────────────────────────

  function computeStatusBadgeClass(status, isOverdue) {
    if (isOverdue || status === "overdue" || status === "denied" || status === "ag_complaint_filed") return "badge badge-red";
    if (status === "fulfilled" || status === "suppressed" || status === "not_found") return "badge badge-emerald";
    if (status === "extended_45d" || status === "awaiting_verification" || status === "appealed") return "badge badge-amber";
    if (status === "sent") return "badge badge-blue";
    return "badge";
  }

  function isRequestOverdue(req) {
    const due = req.status === "appealed" ? req.appeal_due_date : req.due_date;
    if (req.status === "overdue") return true;
    if (ACTIVE_STATUSES.has(req.status) && due && due < todayIso()) return true;
    return false;
  }

  function formatDeadline(req) {
    const due = req.status === "appealed" ? req.appeal_due_date : req.due_date;
    if (!due) return "—";
    if (!ACTIVE_STATUSES.has(req.status)) return due;
    const diff = daysBetween(todayIso(), due);
    if (diff < 0) return `${due} (${Math.abs(diff)}d overdue)`;
    return `${due} (${diff}d left)`;
  }

  function updateTrackerBadge() {
    $("tracker-count-badge").textContent = String(state.requests.length);
  }

  function nextRequestId() {
    return state.requests.reduce((max, r) => Math.max(max, Number(r.id) || 0), 0) + 1;
  }

  function validateRequiredProfile() {
    const name = (state.profile.full_name || "").trim();
    const email = (state.profile.email || "").trim();
    const city = (state.profile.city || "").trim();
    const stateVal = (state.profile.state || "VA").trim().toUpperCase();

    if (!name) {
      showToast("Please enter your Full Name in Step 2.", true);
      $("profile-name").focus();
      return false;
    }
    if (!email) {
      showToast("Please enter your Email Address in Step 2.", true);
      $("profile-email").focus();
      return false;
    }
    if (!city) {
      showToast("Please enter your Virginia City in Step 2.", true);
      $("profile-city").focus();
      return false;
    }
    if (stateVal !== "VA") {
      showToast("VCDPA applies to Virginia residents — set State to VA.", true);
      $("profile-state").focus();
      return false;
    }
    return true;
  }

  function saveCurrentToTracker(brokersToAdd) {
    if (!validateRequiredProfile()) return;
    const targets = brokersToAdd && brokersToAdd.length ? brokersToAdd : [getSelectedBroker()].filter(Boolean);
    if (!targets.length) {
      showToast("Select a broker first.", true);
      return;
    }
    const note = ($("tracker-note").value || "").trim();
    const portalRef = ($("portal-submission-ref").value || "").trim();
    const now = new Date().toISOString();
    let added = 0;

    targets.forEach((broker) => {
      const senderEmail = buildSenderEmail(state.profile, broker);
      const rendered = renderInitialNotice(state.profile, broker, state.requestType, senderEmail);
      const channel = broker.privacy_email ? "email" : (broker.suppression_portal_url || broker.opt_out_url || broker.dsar_portal_url ? "web_form" : "manual");
      const req = {
        id: nextRequestId(),
        broker_slug: broker.slug,
        broker_name: broker.name,
        broker_snapshot: { ...broker },
        request_type: state.requestType,
        status: "draft",
        channel,
        portal_submission_ref: targets.length === 1 ? portalRef : "",
        sender_email: senderEmail,
        recipient: broker.privacy_email || "",
        subject: rendered.subject,
        body: rendered.body,
        created_at: now,
        sent_at: null,
        due_date: null,
        extended: false,
        appeal_sent_at: null,
        appeal_due_date: null,
        events: [{
          timestamp: now,
          event_type: "created",
          from_status: "",
          to_status: "draft",
          note: note || (portalRef ? `Saved with portal ref: ${portalRef}` : "Saved locally via vcdpa-drop."),
        }],
      };
      state.requests.unshift(req);
      added += 1;
    });

    persistRequests();
    showToast(`Saved ${added} request${added === 1 ? "" : "s"} to local tracker.`);
    renderBrokerSelector();
    renderTracker();
  }

  function saveAndMarkPortalSent() {
    if (!validateRequiredProfile()) return;
    const broker = getSelectedBroker();
    if (!broker) {
      showToast("Select a broker first.", true);
      return;
    }
    const portalRef = ($("portal-inline-ref").value || $("portal-submission-ref").value || "").trim();
    const note = ($("tracker-note").value || "").trim();
    const now = new Date().toISOString();
    const senderEmail = buildSenderEmail(state.profile, broker);
    const rendered = renderInitialNotice(state.profile, broker, state.requestType, senderEmail);
    const req = {
      id: nextRequestId(),
      broker_slug: broker.slug,
      broker_name: broker.name,
      broker_snapshot: { ...broker },
      request_type: state.requestType,
      status: "draft",
      channel: "web_form",
      portal_submission_ref: portalRef,
      sender_email: senderEmail,
      recipient: broker.privacy_email || "",
      subject: rendered.subject,
      body: rendered.body,
      created_at: now,
      sent_at: null,
      due_date: null,
      extended: false,
      appeal_sent_at: null,
      appeal_due_date: null,
      events: [{
        timestamp: now,
        event_type: "created",
        from_status: "",
        to_status: "draft",
        note: note || (portalRef ? `Portal ref: ${portalRef}` : "Logged via portal workflow."),
      }],
    };
    const transitionNote = portalRef ? `Submitted via web portal (ref: ${portalRef})` : "Submitted via web portal";
    applySingleTransition(req, "sent", transitionNote);
    state.requests.unshift(req);

    let cascadedCount = 0;
    const cascadeChk = $("portal-cascade-siblings");
    if (cascadeChk && !$("portal-cascade-label").classList.contains("hidden") && cascadeChk.checked) {
      const untrackedSiblings = getSiblingBrokers(broker).filter((s) => !getLatestRequestForBroker(s.slug));
      for (const sib of untrackedSiblings) {
        const sibSender = buildSenderEmail(state.profile, sib);
        const sibRendered = renderInitialNotice(state.profile, sib, state.requestType, sibSender);
        const sibReq = {
          id: nextRequestId(),
          broker_slug: sib.slug,
          broker_name: sib.name,
          broker_snapshot: { ...sib },
          request_type: state.requestType,
          status: "draft",
          channel: "web_form",
          portal_submission_ref: portalRef,
          sender_email: sibSender,
          recipient: sib.privacy_email || "",
          subject: sibRendered.subject,
          body: sibRendered.body,
          created_at: now,
          sent_at: null,
          due_date: null,
          extended: false,
          appeal_sent_at: null,
          appeal_due_date: null,
          events: [{
            timestamp: now,
            event_type: "created",
            from_status: "",
            to_status: "draft",
            note: `Shared opt-out via ${broker.name}`,
          }],
        };
        applySingleTransition(sibReq, "sent", `Shared opt-out via ${broker.name}${portalRef ? ` (ref: ${portalRef})` : ""}`);
        state.requests.unshift(sibReq);
        cascadedCount += 1;
      }
    }

    persistRequests();
    $("portal-inline-ref").value = "";
    $("portal-submission-ref").value = "";
    renderBrokerSelector();
    updateLivePreview();
    renderTracker();
    const sibPart = cascadedCount ? ` (+${cascadedCount} sibling(s))` : "";
    showToast(`Logged portal submission for ${broker.name}${sibPart} — 45-day clock started (due ${req.due_date}).`);
    if (state.profile.auto_advance_portal) {
      $("portal-next-btn").dataset.silent = "1";
      $("portal-next-btn").click();
      delete $("portal-next-btn").dataset.silent;
    }
  }

  function applySingleTransition(req, newStatus, note = "") {
    const allowed = ALLOWED_TRANSITIONS[req.status] || [];
    if (newStatus !== req.status && !allowed.includes(newStatus)) {
      return { ok: false, reason: `Cannot transition from ${req.status} to ${newStatus}.` };
    }
    const nowIso = new Date().toISOString();
    const nowDate = nowIso.slice(0, 10);
    if (newStatus === "sent" && !req.sent_at) {
      req.sent_at = nowIso;
      req.due_date = addDaysIso(nowDate, INITIAL_DAYS);
    } else if (newStatus === "extended_45d") {
      if (req.extended) {
        return { ok: false, reason: "VCDPA § 59.1-577(B)(1) allows only one 45-day extension." };
      }
      if (!req.sent_at) req.sent_at = nowIso;
      req.extended = true;
      req.due_date = addDaysIso(req.sent_at.slice(0, 10), INITIAL_DAYS + EXTENSION_DAYS);
    } else if (newStatus === "appealed") {
      req.appeal_sent_at = nowIso;
      req.appeal_due_date = addDaysIso(nowDate, APPEAL_DAYS);
    }
    const prev = req.status;
    req.status = newStatus;
    req.events.push({
      timestamp: nowIso,
      event_type: "status_change",
      from_status: prev,
      to_status: newStatus,
      note: note.trim(),
    });
    return { ok: true };
  }

  function transitionLocalRequest(reqId, newStatus, note = "") {
    const req = state.requests.find((r) => r.id === reqId);
    if (!req) return;
    const res = applySingleTransition(req, newStatus, note);
    if (!res.ok) {
      showToast(res.reason, true);
      return;
    }
    persistRequests();
    showToast(`Request #${req.id} updated to ${newStatus.replace(/_/g, " ")}.`);
    renderBrokerSelector();
    renderTracker();
    openRequestModal(req.id);
  }

  function exportMailMergeCsv(rows) {
    const emailRows = rows.filter((r) => Boolean(r.recipient));
    if (!emailRows.length) {
      showToast("No email-capable requests selected.", true);
      return;
    }
    const csvCell = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;
    const headers = ["request_id", "broker_name", "status", "to_email", "from_email", "subject", "body", "sent_date", "due_date", "opt_out_url"];
    const lines = [headers.join(",")];
    emailRows.forEach((r) => {
      const broker = state.brokers.find((b) => b.slug === r.broker_slug) || r.broker_snapshot || {};
      lines.push([
        r.id,
        r.broker_name,
        r.status,
        r.recipient,
        r.sender_email,
        r.subject,
        r.body,
        r.sent_at ? r.sent_at.slice(0, 10) : "",
        r.due_date || "",
        broker.suppression_portal_url || broker.opt_out_url || "",
      ].map(csvCell).join(","));
    });
    triggerDownload(`vcdpa-drop-mail-merge-${todayIso()}.csv`, lines.join("\r\n"), "text/csv;charset=utf-8");
    showToast(`Exported ${emailRows.length} request(s) to Mail Merge CSV.`);
  }

  function syncTrackerBulkBar(visibleRows) {
    // Prune deleted IDs
    const validIds = new Set(state.requests.map((r) => r.id));
    for (const id of state.trackerSelected) {
      if (!validIds.has(id)) state.trackerSelected.delete(id);
    }
    const count = state.trackerSelected.size;
    $("tracker-bulk-bar").classList.toggle("hidden", count === 0);
    $("tracker-selected-count").textContent = `${count} selected`;
    const allBox = $("tracker-select-all");
    if (visibleRows && visibleRows.length) {
      const visibleSelected = visibleRows.filter((r) => state.trackerSelected.has(r.id)).length;
      allBox.checked = visibleSelected === visibleRows.length;
      allBox.indeterminate = visibleSelected > 0 && visibleSelected < visibleRows.length;
    } else {
      allBox.checked = false;
      allBox.indeterminate = false;
    }
  }

  function renderTracker() {
    const kpiGrid = $("tracker-kpis");
    kpiGrid.innerHTML = "";
    const stats = {
      total: state.requests.length,
      active: state.requests.filter((r) => ACTIVE_STATUSES.has(r.status)).length,
      overdue: state.requests.filter(isRequestOverdue).length,
      done: state.requests.filter((r) => ["fulfilled", "suppressed", "not_found"].includes(r.status)).length,
      denied: state.requests.filter((r) => ["denied", "appealed"].includes(r.status)).length,
      ag: state.requests.filter((r) => r.status === "ag_complaint_filed").length,
    };
    [
      ["Total Requests", stats.total, ""],
      ["Active Clocks", stats.active, ""],
      ["Overdue", stats.overdue, stats.overdue > 0 ? "danger" : ""],
      ["Fulfilled / Suppressed", stats.done, stats.done > 0 ? "ok" : ""],
      ["Denied / Appealed", stats.denied, ""],
      ["AG Filed", stats.ag, stats.ag > 0 ? "danger" : ""],
    ].forEach(([label, val, cls]) => {
      kpiGrid.appendChild(el("div", { class: "kpi-card" }, [
        el("div", { class: "kpi-label", text: label }),
        el("div", { class: `kpi-value ${cls}`, text: val }),
      ]));
    });

    const total = Math.max(1, state.requests.length);
    const attentionCount = state.requests.filter((r) => isRequestOverdue(r) || r.status === "denied" || r.status === "appealed").length;
    const activeOnlyCount = state.requests.filter((r) => ACTIVE_STATUSES.has(r.status) && !isRequestOverdue(r) && r.status !== "appealed").length;
    const funnel = $("tracker-funnel");
    if (funnel) {
      if (!state.requests.length) {
        funnel.classList.add("hidden");
      } else {
        funnel.classList.remove("hidden");
        $("funnel-seg-done").style.width = `${Math.round((stats.done / total) * 100)}%`;
        $("funnel-seg-active").style.width = `${Math.round((activeOnlyCount / total) * 100)}%`;
        $("funnel-seg-attention").style.width = `${Math.round((attentionCount / total) * 100)}%`;
        $("funnel-legend").textContent = `${stats.done} Fulfilled / Suppressed (${Math.round((stats.done / total) * 100)}%) • ${activeOnlyCount} Active Clock • ${attentionCount} Overdue / Denied / Appealed`;
      }
    }

    const today = todayIso();
    const weekEnd = addDaysIso(today, 7);
    const isDueSoonOrOverdue = (r) => {
      if (isRequestOverdue(r)) return true;
      if (!ACTIVE_STATUSES.has(r.status)) return false;
      const due = r.status === "appealed" ? r.appeal_due_date : r.due_date;
      return Boolean(due && due <= weekEnd);
    };
    const isDueThisWeek = (r) => {
      if (!ACTIVE_STATUSES.has(r.status)) return false;
      const due = r.status === "appealed" ? r.appeal_due_date : r.due_date;
      return Boolean(due && due >= today && due <= weekEnd);
    };
    const isNeedsAction = (r) => isRequestOverdue(r) || r.status === "denied";

    if ($("tfcount-due-overdue")) $("tfcount-due-overdue").textContent = `(${state.requests.filter(isDueSoonOrOverdue).length})`;
    if ($("tfcount-due-week")) $("tfcount-due-week").textContent = `(${state.requests.filter(isDueThisWeek).length})`;
    if ($("tfcount-needs-action")) $("tfcount-needs-action").textContent = `(${state.requests.filter(isNeedsAction).length})`;

    const qf = state.trackerQuickFilter || "";
    document.querySelectorAll("#tracker-quick-chips .chip").forEach((btn) => {
      btn.classList.toggle("active", (btn.dataset.tfilter || "") === qf);
    });

    const filter = $("tracker-status-filter").value;
    let rows = filter ? state.requests.filter((r) => r.status === filter) : [...state.requests];
    if (qf === "due_overdue") rows = rows.filter(isDueSoonOrOverdue);
    else if (qf === "due_week") rows = rows.filter(isDueThisWeek);
    else if (qf === "needs_action") rows = rows.filter(isNeedsAction);
    const sortKey = state.trackerSort?.key || "";
    const sortDir = state.trackerSort?.dir === "desc" ? -1 : 1;
    if (sortKey) {
      const getSortVal = (r) => {
        if (sortKey === "broker") return (r.broker_name || "").toLowerCase();
        if (sortKey === "type") return (r.request_type || "").toLowerCase();
        if (sortKey === "status") return (r.status || "").toLowerCase();
        if (sortKey === "channel") return (r.channel || "").toLowerCase();
        if (sortKey === "deadline") return r.status === "appealed" ? (r.appeal_due_date || "9999-99-99") : (r.due_date || "9999-99-99");
        return "";
      };
      rows.sort((a, b) => getSortVal(a).localeCompare(getSortVal(b), undefined, { numeric: true }) * sortDir);
    }
    document.querySelectorAll(".sort-th-btn").forEach((btn) => {
      const active = btn.dataset.sort === sortKey;
      const ind = btn.querySelector(".sort-ind");
      if (ind) ind.textContent = active ? (sortDir === 1 ? "▲" : "▼") : "⇅";
      const th = btn.closest("th");
      if (th) th.setAttribute("aria-sort", active ? (sortDir === 1 ? "ascending" : "descending") : "none");
    });
    const tbody = $("tracker-tbody");
    tbody.innerHTML = "";
    syncTrackerBulkBar(rows);
    if (!rows.length) {
      tbody.appendChild(el("tr", {}, [
        el("td", { colspan: 7, class: "muted-xs", text: "No tracked requests yet. Generate a notice and click \"Save to Tracker\"." }),
      ]));
      updateCommunityStatsPreview();
      return;
    }

    const renderRow = (r, isChild = false, isLastChild = false) => {
      const overdue = isRequestOverdue(r);
      const isSelected = state.trackerSelected.has(r.id);
      const cb = el("input", {
        type: "checkbox",
        "aria-label": `Select request #${r.id} for ${r.broker_name}`,
        onchange: (e) => {
          if (e.target.checked) state.trackerSelected.add(r.id);
          else state.trackerSelected.delete(r.id);
          tr.classList.toggle("row-selected", e.target.checked);
          syncTrackerBulkBar(rows);
        },
      });
      cb.checked = isSelected;
      const rowCls = [
        "selectable-row",
        isSelected ? "row-selected" : "",
        isChild ? "family-child-row" : "",
        isLastChild ? "family-child-last" : "",
      ].filter(Boolean).join(" ");
      const tr = el("tr", {
        class: rowCls,
        onclick: (e) => {
          if (e.target.closest("button, a, input, label")) return;
          cb.checked = !cb.checked;
          if (cb.checked) state.trackerSelected.add(r.id);
          else state.trackerSelected.delete(r.id);
          tr.classList.toggle("row-selected", cb.checked);
          syncTrackerBulkBar(rows);
        },
      }, [
        el("td", { class: "col-check" }, [cb]),
        el("td", { style: isChild ? "padding-left:1.5rem;" : "" }, [
          el("strong", { text: r.broker_name }),
          el("div", { class: "muted-xs", text: [r.sender_email, r.portal_submission_ref ? `Ref: ${r.portal_submission_ref}` : ""].filter(Boolean).join(" • ") }),
        ]),
        el("td", { text: r.request_type.replace(/_/g, " ") }),
        el("td", {}, [el("span", { class: computeStatusBadgeClass(r.status, overdue), text: r.status.replace(/_/g, " ") })]),
        el("td", { text: r.channel.replace(/_/g, " ") }),
        el("td", { text: formatDeadline(r) }),
        el("td", {}, [
          el("button", { class: "btn btn-secondary btn-xs", type: "button", text: "Manage", onclick: () => openRequestModal(r.id) }),
        ]),
      ]);
      tbody.appendChild(tr);
    };

    const groupByFamily = Boolean($("tracker-group-families")?.checked);
    if (!groupByFamily) {
      rows.forEach((r) => renderRow(r, false));
    } else {
      state.collapsedFamilies = state.collapsedFamilies || new Set();
      const groups = new Map();
      for (const r of rows) {
        const b = state.brokers.find((x) => x.slug === r.broker_slug) || r.broker_snapshot;
        const fam = getBrokerFamilyGroup(b);
        if (fam) {
          if (!groups.has(fam.key)) groups.set(fam.key, { ...fam, rows: [] });
          groups.get(fam.key).rows.push(r);
        }
      }
      const renderedIds = new Set();
      for (const r of rows) {
        if (renderedIds.has(r.id)) continue;
        const b = state.brokers.find((x) => x.slug === r.broker_slug) || r.broker_snapshot;
        const fam = getBrokerFamilyGroup(b);
        const grp = fam ? groups.get(fam.key) : null;
        if (grp && grp.rows.length > 1) {
          if (tbody.children.length > 0) {
            tbody.appendChild(el("tr", { class: "family-group-spacer", "aria-hidden": "true" }, [
              el("td", { colspan: 7 }),
            ]));
          }
          const isCollapsed = state.collapsedFamilies.has(grp.key);
          const allSelected = grp.rows.every((gr) => state.trackerSelected.has(gr.id));
          const gcb = el("input", {
            type: "checkbox",
            "aria-label": `Select all ${grp.rows.length} requests in ${grp.label}`,
            onchange: (e) => {
              grp.rows.forEach((gr) => {
                if (e.target.checked) state.trackerSelected.add(gr.id);
                else state.trackerSelected.delete(gr.id);
              });
              renderTracker();
            },
          });
          gcb.checked = allSelected;
          const toggleBtn = el("button", {
            type: "button",
            class: "btn btn-outline btn-xs",
            style: "margin-right:0.5rem;",
            text: isCollapsed ? `▸ Expand (${grp.rows.length})` : "▾ Collapse",
            onclick: () => {
              if (state.collapsedFamilies.has(grp.key)) state.collapsedFamilies.delete(grp.key);
              else state.collapsedFamilies.add(grp.key);
              renderTracker();
            },
          });
          const statusCounts = grp.rows.reduce((m, gr) => m.set(gr.status, (m.get(gr.status) || 0) + 1), new Map());
          const statusSummary = Array.from(statusCounts.entries())
            .map(([st, cnt]) => `${cnt} ${st.replace(/_/g, " ")}`)
            .join(" • ");
          const hasMixedStatuses = statusCounts.size > 1;

          const leftSide = el("div", { class: "family-group-left" }, [
            toggleBtn,
            el("strong", { text: `${grp.label} (${grp.rows.length} requests)` }),
            hasMixedStatuses ? el("span", { class: "badge badge-amber", text: "Mixed statuses" }) : null,
            el("span", { class: "muted-xs", text: statusSummary }),
          ]);

          const rowChildren = [leftSide];
          if (hasMixedStatuses) {
            const syncStatuses = Array.from(new Set([
              ...grp.rows.map((gr) => gr.status),
              "sent",
              "fulfilled",
              "suppressed",
              "not_found",
              "extended_45d",
            ]));
            const syncSel = el("select", {
              class: "family-sync-select",
              "aria-label": `Set status across ${grp.label}`,
              onclick: (e) => e.stopPropagation(),
            }, syncStatuses.map((st) => el("option", {
              value: st,
              text: st === "fulfilled"
                ? "fulfilled (data deleted)"
                : st === "suppressed"
                  ? "suppressed (hidden / opted out)"
                  : st.replace(/_/g, " "),
            })));
            const syncBtn = el("button", {
              type: "button",
              class: "btn btn-outline btn-xs",
              text: "Set Group Status",
              onclick: (e) => {
                e.stopPropagation();
                const target = syncSel.value;
                let updated = 0;
                let skipped = 0;
                for (const gr of grp.rows) {
                  if (gr.status === target) continue;
                  const res = applySingleTransition(gr, target, `Synced across ${grp.label} group`);
                  if (res.ok) updated += 1;
                  else skipped += 1;
                }
                if (updated) {
                  persistRequests();
                  renderBrokerSelector();
                  updateLivePreview();
                  renderTracker();
                }
                const skipMsg = skipped ? ` (${skipped} skipped)` : "";
                showToast(`Synced ${updated} request(s) in ${grp.label} to ${target.replace(/_/g, " ")}${skipMsg}.`, updated === 0 && skipped > 0);
              },
            });
            rowChildren.push(el("div", { class: "family-group-sync" }, [syncSel, syncBtn]));
          }

          tbody.appendChild(el("tr", { class: "family-group-row" }, [
            el("td", { class: "col-check" }, [gcb]),
            el("td", { colspan: 6 }, [
              el("div", { class: "family-group-bar" }, rowChildren),
            ]),
          ]));
          grp.rows.forEach((gr, idx) => {
            renderedIds.add(gr.id);
            if (!isCollapsed) renderRow(gr, true, idx === grp.rows.length - 1);
          });
        } else {
          renderedIds.add(r.id);
          renderRow(r, false);
        }
      }
    }
    updateCommunityStatsPreview();
  }

  function buildCommunityStatsMarkdown() {
    const includeBrokers = $("community-include-overdue-brokers").checked;
    const byStatus = {};
    const byChannel = {};
    let extendedCount = 0;
    let overdueCount = 0;
    const flaggedBrokers = [];

    state.requests.forEach((r) => {
      byStatus[r.status] = (byStatus[r.status] || 0) + 1;
      byChannel[r.channel] = (byChannel[r.channel] || 0) + 1;
      if (r.extended) extendedCount += 1;
      if (isRequestOverdue(r)) overdueCount += 1;
      if (includeBrokers && (isRequestOverdue(r) || r.status === "denied")) {
        const domain = normalizeDomain(r.broker_snapshot?.website || "");
        flaggedBrokers.push(domain ? `${r.broker_name} (${domain}) — ${r.status}` : `${r.broker_name} — ${r.status}`);
      }
    });

    const lines = [
      "### Anonymized VCDPA Compliance Report",
      `- **Date:** ${todayIso()}`,
      `- **Total Tracked Requests:** ${state.requests.length}`,
      `- **Overdue:** ${overdueCount} | **Used +45d Extension:** ${extendedCount}`,
    ];
    if (Object.keys(byStatus).length) {
      lines.push(`- **By Status:** ${Object.entries(byStatus).map(([k, v]) => `${k}: ${v}`).join(", ")}`);
    }
    if (Object.keys(byChannel).length) {
      lines.push(`- **By Channel:** ${Object.entries(byChannel).map(([k, v]) => `${k}: ${v}`).join(", ")}`);
    }
    if (includeBrokers && flaggedBrokers.length) {
      lines.push("", "**Overdue / Denied Brokers:**");
      Array.from(new Set(flaggedBrokers)).sort().forEach((b) => lines.push(`- ${b}`));
    }
    lines.push("", "_Generated client-side by `vcdpa-drop` with zero PII included._");
    return lines.join("\n");
  }

  function updateCommunityStatsPreview() {
    $("community-stats-preview").textContent = buildCommunityStatsMarkdown();
  }

  function openRequestModal(reqId) {
    const req = state.requests.find((r) => r.id === reqId);
    if (!req) return;
    const broker = state.brokers.find((b) => b.slug === req.broker_slug) || req.broker_snapshot || { name: req.broker_name, slug: req.broker_slug };
    const overdue = isRequestOverdue(req);

    $("modal-title").textContent = `Request #${req.id} — ${req.broker_name}`;
    const body = $("modal-body");
    body.innerHTML = "";

    body.appendChild(el("div", { class: "action-row" }, [
      el("span", { class: computeStatusBadgeClass(req.status, overdue), text: req.status.replace(/_/g, " ") }),
      el("span", { class: "badge", text: `Channel: ${req.channel}` }),
      el("span", { class: "badge", text: `Due: ${formatDeadline(req)}` }),
      req.portal_submission_ref ? el("span", { class: "badge badge-blue", text: `Ref: ${req.portal_submission_ref}` }) : null,
    ]));

    const actions = [];
    if (req.recipient) {
      actions.push(el("a", {
        class: "btn btn-primary btn-xs",
        href: buildMailtoUrl(req.recipient, req.subject, req.body),
        target: "_blank",
        rel: "noopener noreferrer",
        text: "Open in Mail App",
      }));
      actions.push(el("button", {
        class: "btn btn-secondary btn-xs",
        type: "button",
        text: "Download .eml",
        onclick: () => triggerDownload(
          `vcdpa-drop-request-${req.id}-${req.broker_slug}.eml`,
          buildEmlString(state.profile.full_name, req.sender_email, req.recipient, req.subject, req.body, req.id, req.broker_slug),
          "message/rfc822"
        ),
      }));
    }
    actions.push(el("button", {
      class: "btn btn-outline btn-xs",
      type: "button",
      text: "Copy Body",
      onclick: () => copyText(req.body, "Request body copied."),
    }));
    actions.push(el("button", {
      class: "btn btn-danger btn-xs",
      type: "button",
      text: "AG Packet (.md)",
      onclick: () => {
        const pkt = renderAgPacket(state.profile, broker, req);
        triggerDownload(`va-ag-complaint-${req.id}-${req.broker_slug}.md`, pkt.md, "text/markdown");
      },
    }));
    actions.push(el("button", {
      class: "btn btn-subtle btn-xs",
      type: "button",
      text: "AG Packet (.json)",
      onclick: () => {
        const pkt = renderAgPacket(state.profile, broker, req);
        triggerDownload(`va-ag-complaint-${req.id}-${req.broker_slug}.json`, pkt.json, "application/json");
      },
    }));
    actions.push(el("a", {
      class: "btn btn-danger btn-xs",
      href: VA_AG_COMPLAINT_URL,
      target: "_blank",
      rel: "noopener noreferrer",
      text: "VA AG Portal ↗",
    }));
    actions.push(el("button", {
      class: "btn btn-subtle btn-xs",
      type: "button",
      text: "Load in Generator",
      onclick: () => {
        state.selectedBrokerSlug = req.broker_slug;
        $("request-modal").classList.add("hidden");
        switchView("generator");
        renderBrokerSelector();
        updateLivePreview();
      },
    }));
    body.appendChild(el("div", { class: "action-row" }, actions));

    const allowed = ALLOWED_TRANSITIONS[req.status] || [];
    if (allowed.length) {
      const statusOptionLabel = (s) => {
        if (s === "fulfilled") return "fulfilled (data deleted)";
        if (s === "suppressed") return "suppressed (hidden / opted out)";
        return s.replace(/_/g, " ");
      };
      const select = el("select", {}, allowed.map((s) => el("option", { value: s, text: statusOptionLabel(s) })));
      const noteInput = el("input", { type: "text", placeholder: "Optional note (confirmation ID, reason for extension/denial)..." });
      body.appendChild(el("form", {
        class: "broker-summary stack-sm",
        onsubmit: (e) => {
          e.preventDefault();
          transitionLocalRequest(req.id, select.value, noteInput.value);
        },
      }, [
        el("strong", { text: "Update Statutory Status" }),
        el("div", { class: "row-2" }, [select, noteInput]),
        el("button", { class: "btn btn-primary btn-xs", type: "submit", text: "Save Status Transition" }),
      ]));
    }

    body.appendChild(el("div", { class: "preview-surface mt-sm" }, [
      el("pre", { class: "preview-document", text: `Subject: ${req.subject}\n\n${req.body}` }),
    ]));

    body.appendChild(el("h3", { style: "font-size:0.86rem;margin:0.9rem 0 0.35rem;", text: "Audit Trail" }));
    body.appendChild(el("ul", { class: "event-list" }, (req.events || []).map((ev) =>
      el("li", { text: `${ev.timestamp.slice(0, 19).replace("T", " ")} UTC — ${ev.from_status || "new"} → ${ev.to_status}${ev.note ? ` | ${ev.note}` : ""}` })
    )));

    body.appendChild(el("div", { class: "align-right mt-sm" }, [
      el("button", {
        class: "link-btn danger-link",
        type: "button",
        text: "Delete request from local tracker",
        onclick: () => {
          state.requests = state.requests.filter((r) => r.id !== req.id);
          persistRequests();
          $("request-modal").classList.add("hidden");
          renderBrokerSelector();
          renderTracker();
          showToast(`Deleted request #${req.id}.`);
        },
      }),
    ]));

    $("request-modal").classList.remove("hidden");
  }

  // ── View Switching ──────────────────────────────────────────────────

  function renderDirectory() {
    const tbody = $("directory-tbody");
    if (!tbody) return;
    tbody.innerHTML = "";
    const q = ($("dir-search-input")?.value || "").trim().toLowerCase();
    const srcFilter = $("dir-source-filter")?.value || "";
    let list = state.brokers.filter((b) => {
      if (srcFilter === "confirmed" && getExposure(b.slug).status !== "confirmed") return false;
      if (["ca_cppa", "optery", "markramm"].includes(srcFilter) && !(b.sources || []).some((s) => s.toLowerCase().includes(srcFilter))) return false;
      if (["email", "web_form", "manual"].includes(srcFilter) && b.intake_method !== srcFilter) return false;
      if (q) {
        const hay = [b.name, b.dba, b.website, b.broker_type, b.notes, b.privacy_email, (b.sources || []).join(" ")].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sortKey = state.dirSort?.key || "";
    const sortDir = state.dirSort?.dir === "desc" ? -1 : 1;
    if (sortKey) {
      const getVal = (b) => {
        if (sortKey === "name") return (b.name || "").toLowerCase();
        if (sortKey === "category") return (b.broker_type || b.notes || "").toLowerCase();
        if (sortKey === "sources") return (b.sources || []).join(",").toLowerCase();
        if (sortKey === "channel") return (b.intake_method || "").toLowerCase();
        return "";
      };
      list.sort((a, b) => getVal(a).localeCompare(getVal(b), undefined, { numeric: true }) * sortDir);
    }

    document.querySelectorAll(".dir-sort-btn").forEach((btn) => {
      const active = btn.dataset.dirSort === sortKey;
      const ind = btn.querySelector(".sort-ind");
      if (ind) ind.textContent = active ? (sortDir === 1 ? "▲" : "▼") : "⇅";
      const th = btn.closest("th");
      if (th) th.setAttribute("aria-sort", active ? (sortDir === 1 ? "ascending" : "descending") : "none");
    });

    if (!list.length) {
      tbody.appendChild(el("tr", {}, [
        el("td", { colspan: 5, class: "muted-xs", text: "No brokers match the current directory filter." }),
      ]));
      return;
    }

    const renderDirRow = (b, isChild = false, isLastChild = false) => {
      const domain = normalizeDomain(b.website);
      const portalUrl = b.suppression_portal_url || b.opt_out_url || b.dsar_portal_url;
      const expStatus = getExposure(b.slug).status;
      const brokerCell = el("td", { style: isChild ? "padding-left:1.5rem;" : "" }, [
        el("strong", { text: b.name }),
        domain ? el("div", { class: "muted-xs", text: domain }) : null,
        b.dba ? el("div", { class: "muted-xs", text: `DBA: ${b.dba}` }) : null,
        expStatus === "confirmed" ? el("span", { class: "badge badge-emerald", style: "margin-top:0.2rem;", text: "confirmed" }) : null,
      ]);
      const catCell = el("td", {}, [
        b.broker_type ? el("div", { style: "font-weight:600;font-size:0.75rem;", text: b.broker_type }) : null,
        b.notes ? el("div", { class: "muted-xs", text: b.notes.slice(0, 140) + (b.notes.length > 140 ? "…" : "") }) : (!b.broker_type ? el("span", { class: "muted-xs", text: "—" }) : null),
      ]);
      const srcCell = el("td", {}, (b.sources || []).length
        ? (b.sources || []).map((s) => el("span", { class: "badge", style: "margin-right:0.25rem;margin-bottom:0.2rem;", text: s }))
        : [el("span", { class: "muted-xs", text: "—" })]);
      const contactCell = el("td", {}, [
        el("div", {}, [el("span", { class: "badge", text: (b.intake_method || "manual").replace(/_/g, " ") })]),
        b.privacy_email ? el("div", { class: "muted-xs", text: b.privacy_email }) : null,
        portalUrl ? el("div", {}, [el("a", { href: portalUrl, target: "_blank", rel: "noopener noreferrer", class: "muted-xs", text: normalizeDomain(portalUrl) || "Portal ↗" })]) : null,
        !b.privacy_email && !portalUrl && b.mailing_address ? el("div", { class: "muted-xs", text: b.mailing_address.slice(0, 60) }) : null,
      ]);
      const actionCell = el("td", {}, [
        el("button", {
          type: "button",
          class: "btn btn-outline btn-xs",
          text: "Load →",
          onclick: () => {
            state.selectedBrokerSlug = b.slug;
            switchView("generator");
            renderBrokerSelector();
            updateLivePreview();
          },
        }),
      ]);
      const dirCls = [
        isChild ? "family-child-row" : "",
        isLastChild ? "family-child-last" : "",
      ].filter(Boolean).join(" ");
      tbody.appendChild(el("tr", { class: dirCls }, [brokerCell, catCell, srcCell, contactCell, actionCell]));
    };

    const groupByFamily = Boolean($("dir-group-families")?.checked);
    if (!groupByFamily) {
      list.forEach((b) => renderDirRow(b, false));
      return;
    }

    state.collapsedDirFamilies = state.collapsedDirFamilies || new Set();
    const groups = new Map();
    for (const b of list) {
      const fam = getBrokerFamilyGroup(b);
      if (fam) {
        if (!groups.has(fam.key)) groups.set(fam.key, { ...fam, items: [] });
        groups.get(fam.key).items.push(b);
      }
    }
    const groupedFirst = Boolean($("dir-grouped-first")?.checked);
    const orderedList = groupedFirst
      ? [
          ...list.filter((b) => {
            const fam = getBrokerFamilyGroup(b);
            return fam && (groups.get(fam.key)?.items.length || 0) > 1;
          }),
          ...list.filter((b) => {
            const fam = getBrokerFamilyGroup(b);
            return !fam || (groups.get(fam.key)?.items.length || 0) <= 1;
          }),
        ]
      : list;

    const seen = new Set();
    for (const b of orderedList) {
      if (seen.has(b.slug)) continue;
      const fam = getBrokerFamilyGroup(b);
      const grp = fam ? groups.get(fam.key) : null;
      if (grp && grp.items.length > 1) {
        if (tbody.children.length > 0) {
          tbody.appendChild(el("tr", { class: "family-group-spacer", "aria-hidden": "true" }, [
            el("td", { colspan: 5 }),
          ]));
        }
        const isCollapsed = state.collapsedDirFamilies.has(grp.key);
        const toggleBtn = el("button", {
          type: "button",
          class: "btn btn-outline btn-xs",
          style: "margin-right:0.5rem;",
          text: isCollapsed ? `▸ Expand (${grp.items.length})` : "▾ Collapse",
          onclick: () => {
            if (state.collapsedDirFamilies.has(grp.key)) state.collapsedDirFamilies.delete(grp.key);
            else state.collapsedDirFamilies.add(grp.key);
            renderDirectory();
          },
        });
        tbody.appendChild(el("tr", { class: "family-group-row" }, [
          el("td", { colspan: 5 }, [
            toggleBtn,
            el("strong", { text: `${grp.label} (${grp.items.length} brokers)` }),
          ]),
        ]));
        grp.items.forEach((item, idx) => {
          seen.add(item.slug);
          if (!isCollapsed) renderDirRow(item, true, idx === grp.items.length - 1);
        });
      } else {
        seen.add(b.slug);
        renderDirRow(b, false);
      }
    }
  }

  function renderImports() {
    const badge = $("imports-count-badge");
    if (badge) badge.textContent = String((state.importHistory || []).length);
    const tbody = $("imports-tbody");
    if (!tbody) return;
    tbody.innerHTML = "";
    const list = state.importHistory || [];
    if (!list.length) {
      tbody.appendChild(el("tr", {}, [
        el("td", { colspan: 5, class: "muted-xs", text: "No imports recorded yet. Import a registry CSV/JSON or exposure scan to track file hashes and diffs." }),
      ]));
      return;
    }
    for (const item of list) {
      const when = item.imported_at ? item.imported_at.replace("T", " ").slice(0, 19) + "Z" : "—";
      const shortHash = item.sha256 ? item.sha256.slice(0, 12) : "—";
      const changeParts = [`+${item.inserted} new`, `${item.updated} merged`];
      if (item.exposures) changeParts.push(`${item.exposures} triage`);
      if (item.scan_diff) {
        changeParts.push(`scan: ${item.scan_diff.new} new / ${item.scan_diff.still} still / ${item.scan_diff.cleared} cleared`);
      }
      const hashBtn = item.sha256
        ? el("button", {
            type: "button",
            class: "btn btn-outline btn-xs",
            title: `Click to copy full SHA-256: ${item.sha256}`,
            text: shortHash,
            onclick: () => copyText(item.sha256, `Copied SHA-256 (${shortHash}…)`) ,
          })
        : el("span", { class: "muted-xs", text: "—" });
      tbody.appendChild(el("tr", {}, [
        el("td", { class: "muted-xs", text: when }),
        el("td", {}, [
          el("strong", { text: item.filename || "pasted-data" }),
          item.duplicate_of ? el("div", {}, [el("span", { class: "badge badge-amber", text: "Duplicate hash (already imported)" })]) : null,
        ]),
        el("td", {}, [el("span", { class: "badge", text: item.format || "unknown" })]),
        el("td", {}, [hashBtn]),
        el("td", { class: "muted-xs", text: changeParts.join(" • ") }),
      ]));
    }
  }

  function switchView(view) {
    state.activeView = view;
    document.querySelectorAll(".mode-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === view);
    });
    $("view-generator").classList.toggle("hidden", view !== "generator");
    $("view-tracker").classList.toggle("hidden", view !== "tracker");
    const dirView = $("view-directory");
    if (dirView) dirView.classList.toggle("hidden", view !== "directory");
    const impView = $("view-imports");
    if (impView) impView.classList.toggle("hidden", view !== "imports");
    const targetHash = view === "tracker" ? "#tracker" : view === "directory" ? "#brokers" : view === "imports" ? "#imports" : "";
    const targetUrl = `${window.location.pathname}${window.location.search}${targetHash}`;
    if (window.location.hash !== targetHash) {
      try {
        history.replaceState(null, "", targetUrl);
      } catch {
        /* ignore */
      }
    }
    if (view === "tracker") renderTracker();
    if (view === "directory") renderDirectory();
    if (view === "imports") renderImports();
  }

  // ── Registry Import Handler ─────────────────────────────────────────

  async function importRegistryText(text, sourceLabel, statusBoxId = "import-status-box") {
    const statusBox = $(statusBoxId);
    statusBox.classList.remove("error", "hidden");
    try {
      const hadBrokers = state.brokers.length > 0;
      const adapter = $("import-adapter-select").value;
      const result = parseRegistryText(text, sourceLabel, adapter);
      if (!result.brokers.length) throw new Error("No valid broker records found. Check format (CA CPPA CSV or JSON array with 'name' fields).");
      const fileHash = await sha256Hex(text);
      const prevDup = fileHash ? (state.importHistory || []).find((h) => h.sha256 === fileHash) : null;
      const summary = mergeBrokersIntoStore(result.brokers);
      state.importHistory = [
        {
          id: Date.now(),
          imported_at: new Date().toISOString(),
          filename: sourceLabel,
          format: result.source,
          sha256: fileHash,
          inserted: summary.inserted,
          updated: summary.updated,
          total: summary.total,
          exposures: summary.exposuresImported,
          scan_diff: summary.scanDiff
            ? {
                new: summary.scanDiff.newlyConfirmed.length,
                still: summary.scanDiff.stillConfirmed.length,
                cleared: summary.scanDiff.clearedConfirmed.length,
              }
            : null,
          duplicate_of: prevDup ? prevDup.imported_at : null,
        },
        ...(state.importHistory || []),
      ].slice(0, 100);
      persistImports();
      renderImports();
      if (summary.exposuresImported && state.activeFilter === "false_positive") {
        // leave filter untouched
      } else if (state.activeFilter !== "all" && summary.inserted > 0) {
        state.activeFilter = "all";
        document.querySelectorAll("#intake-chips .chip").forEach((c) => {
          c.classList.toggle("active", (c.dataset.filter || "all") === "all");
        });
      }
      const expMsg = summary.exposuresImported ? ` • ${summary.exposuresImported} triage record(s)` : "";
      const enrichMsg = summary.selectedEnriched ? " • Current broker enriched!" : "";
      statusBox.textContent = `Imported ${sourceLabel} (${result.source})\n+${summary.inserted} new • ${summary.updated} merged • ${summary.total} total${expMsg}${enrichMsg}`;
      if (!hadBrokers) {
        switchView("generator");
      }
      if (statusBoxId === "hero-status-box") $("hero-paste-textarea").value = "";
      else $("paste-import-textarea").value = "";
      renderBrokerSelector();
      renderScanDiffBanner(summary.scanDiff);
      updateLivePreview();
      renderTracker();
      showToast(`Imported: +${summary.inserted} new, ${summary.updated} merged (${summary.total} total)${expMsg}${enrichMsg}`);
    } catch (err) {
      statusBox.classList.add("error");
      statusBox.textContent = `Import failed: ${err.message}`;
      showToast(err.message, true);
    }
  }

  async function handleRegistryFile(file, statusBoxId = "import-status-box") {
    if (!file) return;
    await importRegistryText(await file.text(), file.name, statusBoxId);
  }

  // ── Profile Form Sync ───────────────────────────────────────────────

  function populateProfileInputs() {
    $("profile-name").value = state.profile.full_name || "";
    $("profile-email").value = state.profile.email || "";
    $("profile-city").value = state.profile.city || "";
    $("profile-state").value = state.profile.state || "VA";
    $("profile-zip").value = state.profile.zip_code || "";
    $("profile-street").value = state.profile.street_address || "";
    $("profile-phone").value = state.profile.phone || "";
    $("profile-dob").value = state.profile.date_of_birth || "";
    $("profile-record-emails").value = state.profile.record_emails || "";
    $("strict-optional-fields").checked = state.profile.strict_optional_fields !== false;
    $("portal-auto-advance").checked = Boolean(state.profile.auto_advance_portal);
    $("alias-domain").value = state.profile.alias_domain || "";
    $("alias-override").value = state.profile.sender_email_override || "";
    $("override-plus-alias").checked = Boolean(state.profile.override_plus_alias);
    $("request-date").value = state.requestDate;
    syncAliasModeUi();
  }

  function bindProfileInput(id, key, isCheckbox = false) {
    const node = $(id);
    const handler = () => {
      state.profile[key] = isCheckbox ? node.checked : node.value;
      persistProfile();
      updateLivePreview();
    };
    node.addEventListener(isCheckbox ? "change" : "input", handler);
  }

  // ── Event Wiring ────────────────────────────────────────────────────

  function wireEvents() {
    document.querySelectorAll(".mode-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    $("identity-collapse-btn").addEventListener("click", () => {
      if (!isIdentityReady()) return;
      state.identityCollapsed = true;
      syncIdentityCollapseUi();
    });
    $("identity-edit-btn").addEventListener("click", () => {
      state.identityCollapsed = false;
      syncIdentityCollapseUi();
      $("profile-name").focus();
    });
    document.querySelectorAll("#step3-channel-tabs .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.step3ChannelTab = btn.dataset.channelTab || "email";
        updateLivePreview();
      });
    });

    document.querySelectorAll("#intake-chips .chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        document.querySelectorAll("#intake-chips .chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        state.activeFilter = chip.dataset.filter || "all";
        renderBrokerSelector();
        updateLivePreview();
      });
    });

    document.querySelectorAll("#triage-status-group .triage-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        const b = getSelectedBroker();
        if (!b) return;
        updateExposure(b.slug, { status: btn.dataset.triage });
        renderFilterCounts();
        renderSelectedBrokerCard();
        renderBatchList(filteredBrokers());
        updateLivePreview();
      });
    });

    document.querySelectorAll("#exposed-field-tags .tag-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const b = getSelectedBroker();
        if (!b) return;
        const exp = getExposure(b.slug);
        const field = btn.dataset.field;
        const nextFields = exp.exposed_fields.includes(field)
          ? exp.exposed_fields.filter((f) => f !== field)
          : [...exp.exposed_fields, field];
        updateExposure(b.slug, { exposed_fields: nextFields });
        btn.classList.toggle("active", nextFields.includes(field));
        updateLivePreview();
      });
    });

    $("triage-evidence-note").addEventListener("input", (e) => {
      const b = getSelectedBroker();
      if (!b) return;
      updateExposure(b.slug, { evidence_note: e.target.value });
      updateLivePreview();
    });

    $("triage-profile-url").addEventListener("input", (e) => {
      const b = getSelectedBroker();
      if (!b) return;
      const safeUrl = normalizeUrl(e.target.value);
      updateExposure(b.slug, { profile_url: safeUrl });
      const urlOpen = $("triage-profile-url-open");
      if (safeUrl) {
        urlOpen.href = safeUrl;
        urlOpen.classList.remove("hidden");
      } else {
        urlOpen.href = "#";
        urlOpen.classList.add("hidden");
      }
      renderSelectedBrokerCard();
      updateLivePreview();
    });

    function getLlmPromptText() {
      return Array.isArray(LLM_CONVERSION_PROMPT)
        ? LLM_CONVERSION_PROMPT.join("\n")
        : String(LLM_CONVERSION_PROMPT);
    }

    function openLlmPromptModal() {
      $("llm-prompt-textarea").value = getLlmPromptText();
      $("llm-prompt-modal").classList.remove("hidden");
      $("llm-prompt-textarea").focus();
    }

    function closeLlmPromptModal() {
      $("llm-prompt-modal").classList.add("hidden");
    }

    $("copy-llm-prompt-btn").addEventListener("click", openLlmPromptModal);
    $("empty-copy-prompt-btn").addEventListener("click", openLlmPromptModal);
    $("hero-copy-prompt-btn").addEventListener("click", openLlmPromptModal);

    $("llm-prompt-modal-close-btn").addEventListener("click", closeLlmPromptModal);
    $("llm-prompt-modal-backdrop").addEventListener("click", closeLlmPromptModal);
    $("llm-prompt-modal-copy-btn").addEventListener("click", () => {
      const promptText = $("llm-prompt-textarea").value || getLlmPromptText();
      copyText(promptText, "LLM conversion prompt copied — redact PII before pasting your report.");
      const copyBtn = $("llm-prompt-modal-copy-btn");
      const origText = copyBtn.textContent;
      copyBtn.textContent = "Copied!";
      setTimeout(() => { copyBtn.textContent = origText; }, 1500);
    });

    $("empty-load-demo-btn").addEventListener("click", loadDemoBrokers);

    // Front-and-center onboarding hero wiring
    const heroDz = $("hero-dropzone");
    heroDz.addEventListener("dragover", (e) => { e.preventDefault(); heroDz.classList.add("dragover"); });
    heroDz.addEventListener("dragleave", () => heroDz.classList.remove("dragover"));
    heroDz.addEventListener("drop", (e) => {
      e.preventDefault();
      heroDz.classList.remove("dragover");
      if (e.dataTransfer.files && e.dataTransfer.files.length) handleRegistryFile(e.dataTransfer.files[0], "hero-status-box");
    });
    $("hero-file-input").addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length) handleRegistryFile(e.target.files[0], "hero-status-box");
      e.target.value = "";
    });
    $("hero-import-btn").addEventListener("click", async () => {
      const raw = $("hero-paste-textarea").value.trim();
      if (!raw) {
        showToast("Drop a file or paste JSON/CSV data first.", true);
        return;
      }
      await importRegistryText(
        raw,
        raw.startsWith("[") || raw.startsWith("{") ? "pasted-data.json" : "pasted-data.csv",
        "hero-status-box"
      );
    });
    $("hero-load-demo-btn").addEventListener("click", loadDemoBrokers);
    $("hero-start-tour-btn").addEventListener("click", () => startTour(0));

    $("paste-import-btn").addEventListener("click", async () => {
      const raw = $("paste-import-textarea").value.trim();
      if (!raw) {
        showToast("Paste JSON or CSV data first.", true);
        return;
      }
      await importRegistryText(raw, raw.startsWith("[") || raw.startsWith("{") ? "pasted-data.json" : "pasted-data.csv");
    });

    $("broker-search-input").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderBrokerSelector();
      updateLivePreview();
    });

    $("broker-select").addEventListener("change", (e) => {
      state.selectedBrokerSlug = e.target.value;
      renderSelectedBrokerCard();
      updateLivePreview();
    });

    $("batch-select-all").addEventListener("change", (e) => {
      const list = filteredBrokers();
      list.forEach((b) => {
        if (e.target.checked) {
          if (getExposure(b.slug).status !== "false_positive" && !getLatestRequestForBroker(b.slug)) {
            state.batchSelected.add(b.slug);
          }
        } else {
          state.batchSelected.delete(b.slug);
        }
      });
      renderBatchList(list);
    });

    $("batch-save-btn").addEventListener("click", () => {
      const targets = state.brokers.filter((b) => state.batchSelected.has(b.slug));
      if (!targets.length) {
        showToast("Check at least one broker in the batch list first.", true);
        return;
      }
      saveCurrentToTracker(targets);
      state.batchSelected.clear();
      $("batch-select-all").checked = false;
      renderBatchList(filteredBrokers());
      switchView("tracker");
    });

    const dz = $("registry-dropzone");
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("dragover");
      if (e.dataTransfer.files && e.dataTransfer.files.length) handleRegistryFile(e.dataTransfer.files[0]);
    });
    $("registry-file-input").addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length) handleRegistryFile(e.target.files[0]);
      e.target.value = "";
    });

    $("reset-demo-brokers-btn").addEventListener("click", loadDemoBrokers);

    $("clear-brokers-btn").addEventListener("click", () => {
      state.brokers = [];
      state.selectedBrokerSlug = "";
      state.batchSelected.clear();
      persistBrokers();
      renderBrokerSelector();
      renderScanDiffBanner(null);
      updateLivePreview();
      showToast("Local broker directory cleared.");
    });

    bindProfileInput("profile-name", "full_name");
    bindProfileInput("profile-email", "email");
    bindProfileInput("profile-city", "city");
    bindProfileInput("profile-state", "state");
    bindProfileInput("profile-zip", "zip_code");
    bindProfileInput("profile-street", "street_address");
    bindProfileInput("profile-phone", "phone");
    bindProfileInput("profile-dob", "date_of_birth");
    bindProfileInput("profile-record-emails", "record_emails");
    bindProfileInput("strict-optional-fields", "strict_optional_fields", true);
    bindProfileInput("portal-auto-advance", "auto_advance_portal", true);
    bindProfileInput("alias-domain", "alias_domain");
    bindProfileInput("alias-override", "sender_email_override");
    bindProfileInput("override-plus-alias", "override_plus_alias", true);
    document.querySelectorAll("#alias-mode-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.profile.alias_mode = btn.dataset.aliasMode;
        state.profile.use_plus_alias = state.profile.alias_mode === "plus";
        persistProfile();
        syncAliasModeUi();
        updateLivePreview();
      });
    });
    $("portal-submission-ref").addEventListener("input", () => {
      if ($("portal-inline-ref").value !== $("portal-submission-ref").value) {
        $("portal-inline-ref").value = $("portal-submission-ref").value;
      }
      updateLivePreview();
    });
    $("portal-inline-ref").addEventListener("input", () => {
      if ($("portal-submission-ref").value !== $("portal-inline-ref").value) {
        $("portal-submission-ref").value = $("portal-inline-ref").value;
      }
      updateLivePreview();
    });
    $("portal-mark-sent-btn").addEventListener("click", saveAndMarkPortalSent);

    function openPortalSideBySide() {
      const b = getSelectedBroker();
      if (!b) return;
      const portalUrl = b.suppression_portal_url || b.opt_out_url || b.dsar_portal_url;
      if (!portalUrl) {
        showToast("No portal URL on file for this broker.", true);
        return;
      }
      const availW = window.screen?.availWidth || 1280;
      const availH = window.screen?.availHeight || 860;
      const width = Math.max(520, Math.min(720, Math.round(availW * 0.48)));
      const height = Math.max(620, Math.round(availH * 0.9));
      const left = Math.max(0, availW - width - 16);
      const top = 36;
      const features = `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;
      const win = window.open(portalUrl, "vcdpa_drop_portal", features);
      if (win) {
        win.opener = null;
        showToast(`Opened ${b.name} portal in side-by-side window.`);
      } else {
        showToast("Popup blocked — allow popups or click the portal button.", true);
      }
    }

    function selectNextPortalBroker() {
      const silent = $("portal-next-btn").dataset.silent === "1";
      const currentSlug = state.selectedBrokerSlug;
      const candidates = state.brokers
        .filter((b) => Boolean(b.suppression_portal_url || b.opt_out_url || b.dsar_portal_url))
        .filter((b) => !getLatestRequestForBroker(b.slug) && b.slug !== currentSlug)
        .filter((b) => getExposure(b.slug).status !== "false_positive")
        .sort((a, b) => {
          const ac = getExposure(a.slug).status === "confirmed" ? 0 : 1;
          const bc = getExposure(b.slug).status === "confirmed" ? 0 : 1;
          if (ac !== bc) return ac - bc;
          return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
        });
      if (!candidates.length) {
        if (!silent) showToast("No more untracked portal brokers left!", false);
        return;
      }
      const next = candidates[0];
      state.selectedBrokerSlug = next.slug;
      // Ensure active filter won't hide the next portal broker
      if (!brokerMatchesFilter(next, state.activeFilter)) {
        state.activeFilter = "all";
        document.querySelectorAll("#intake-chips .chip").forEach((c) => {
          c.classList.toggle("active", (c.dataset.filter || "all") === "all");
        });
      }
      renderBrokerSelector();
      updateLivePreview();
      if (!silent) showToast(`Next portal: ${next.name}`);
    }

    $("portal-popup-btn").addEventListener("click", openPortalSideBySide);
    $("portal-next-btn").addEventListener("click", selectNextPortalBroker);

    window.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (state.activeView !== "generator") return;
      if (tourState.active) return;
      if (!$("llm-prompt-modal").classList.contains("hidden") || !$("hb638-modal").classList.contains("hidden") || !$("reset-modal").classList.contains("hidden") || !$("request-modal").classList.contains("hidden")) return;
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || document.activeElement?.isContentEditable) return;
      if ($("portal-workflow-panel").classList.contains("hidden")) return;

      if (e.key >= "1" && e.key <= "9") {
        const idx = Number(e.key) - 1;
        const chips = document.querySelectorAll("#portal-quick-copy-chips .copy-chip");
        if (chips[idx]) {
          e.preventDefault();
          chips[idx].click();
        }
      } else if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        openPortalSideBySide();
      } else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        $("portal-inline-ref").focus();
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        selectNextPortalBroker();
      }
    });

    $("request-type-select").addEventListener("change", (e) => {
      state.requestType = e.target.value;
      updateLivePreview();
    });

    $("request-date").addEventListener("input", (e) => {
      state.requestDate = e.target.value || todayIso();
      updateLivePreview();
    });

    $("appeal-reason").addEventListener("input", updateLivePreview);

    document.querySelectorAll("#notice-mode-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#notice-mode-group .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.noticeMode = btn.dataset.mode;
        if (state.noticeMode === "ag_packet" && state.exportFormat === "eml") {
          state.exportFormat = state.agFormat || "md";
        } else if (state.noticeMode !== "ag_packet" && state.exportFormat !== "eml") {
          state.exportFormat = "eml";
        }
        updateLivePreview();
      });
    });

    $("reset-optional-btn").addEventListener("click", () => {
      state.profile.street_address = "";
      state.profile.phone = "";
      state.profile.date_of_birth = "";
      state.profile.record_emails = "";
      $("profile-street").value = "";
      $("profile-phone").value = "";
      $("profile-dob").value = "";
      $("profile-record-emails").value = "";
      $("appeal-reason").value = "";
      $("portal-submission-ref").value = "";
      $("portal-inline-ref").value = "";
      $("tracker-note").value = "";
      state.profile.sender_email_override = "";
      $("alias-override").value = "";
      persistProfile();
      updateLivePreview();
      showToast("Optional identifiers cleared.");
    });

    document.querySelectorAll("#export-kind-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.exportFormat = btn.dataset.exportKind === "ag" ? (state.agFormat || "md") : "eml";
        updateLivePreview();
      });
    });

    document.querySelectorAll('input[name="agFormat"]').forEach((radio) => {
      radio.addEventListener("change", (e) => {
        if (e.target.checked) {
          state.agFormat = e.target.value;
          state.exportFormat = e.target.value;
          updateLivePreview();
        }
      });
    });

    $("mailto-btn").addEventListener("click", (e) => {
      if (!validateRequiredProfile()) {
        e.preventDefault();
        return;
      }
    });

    $("copy-btn").addEventListener("click", async () => {
      const bundle = getCurrentPreviewBundle();
      if (!bundle) return;
      if (!validateRequiredProfile()) return;
      const text = state.noticeMode === "ag_packet" ? bundle.previewText : `Subject: ${bundle.subject}\n\n${bundle.body}`;
      const ok = await copyText(text, "Notice copied to clipboard.");
      if (ok) {
        $("copy-label").textContent = "Copied!";
        setTimeout(() => { $("copy-label").textContent = "Copy to Clipboard"; }, 1800);
      }
    });

    $("copy-preview-body-btn").addEventListener("click", async () => {
      const bundle = getCurrentPreviewBundle();
      if (!bundle) return;
      const btn = $("copy-preview-body-btn");
      const label = state.noticeMode === "ag_packet" ? "Packet copied to clipboard." : "Message body copied to clipboard.";
      const ok = await copyText(bundle.previewText, label);
      flashCopyIcon(btn, ok);
    });

    $("download-btn").addEventListener("click", () => {
      const bundle = getCurrentPreviewBundle();
      if (!bundle) return;
      if (!validateRequiredProfile()) return;
      if (state.exportFormat === "md") {
        triggerDownload(`va-ag-complaint-${bundle.broker.slug}.md`, bundle.packet.md, "text/markdown");
      } else if (state.exportFormat === "json") {
        triggerDownload(`va-ag-complaint-${bundle.broker.slug}.json`, bundle.packet.json, "application/json");
      } else {
        triggerDownload(
          `vcdpa-drop-${bundle.broker.slug}.eml`,
          buildEmlString(state.profile.full_name, bundle.senderEmail, bundle.broker.privacy_email, bundle.subject, bundle.body, "draft", bundle.broker.slug),
          "message/rfc822"
        );
      }
      showToast(`Downloaded ${state.exportFormat.toUpperCase()} file.`);
    });

    $("save-tracker-btn").addEventListener("click", () => saveCurrentToTracker());

    $("open-mailmerge-flow-btn").addEventListener("click", () => {
      if (state.requests.some((r) => Boolean(r.recipient))) {
        switchView("tracker");
        showToast("Click 'Mail Merge CSV' in the toolbar to export your email-ready requests.");
      } else {
        const batch = $("batch-details");
        batch.open = true;
        batch.scrollIntoView({ behavior: "smooth", block: "center" });
        showToast("Select brokers below and click 'Add Selected to Local Tracker', then export Mail Merge CSV.");
      }
    });

    $("tracker-status-filter").addEventListener("change", renderTracker);
    document.querySelectorAll("#tracker-quick-chips .chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.trackerQuickFilter = btn.dataset.tfilter || "";
        renderTracker();
      });
    });
    $("tracker-group-families")?.addEventListener("change", renderTracker);
    $("dir-search-input")?.addEventListener("input", renderDirectory);
    $("dir-source-filter")?.addEventListener("change", renderDirectory);
    $("dir-group-families")?.addEventListener("change", renderDirectory);
    $("dir-grouped-first")?.addEventListener("change", renderDirectory);
    $("goto-imports-btn")?.addEventListener("click", () => switchView("imports"));
    $("gen-empty-goto-imports-btn")?.addEventListener("click", () => switchView("imports"));
    $("clear-imports-btn")?.addEventListener("click", () => {
      state.importHistory = [];
      persistImports();
      renderImports();
      showToast("Import history cleared.");
    });
    document.querySelectorAll(".dir-sort-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.dirSort;
        if (!key) return;
        const cur = state.dirSort || { key: "", dir: "asc" };
        if (cur.key !== key) state.dirSort = { key, dir: "asc" };
        else if (cur.dir === "asc") state.dirSort = { key, dir: "desc" };
        else state.dirSort = { key: "", dir: "asc" };
        renderDirectory();
      });
    });
    document.querySelectorAll(".sort-th-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.sort;
        if (!key) return;
        const cur = state.trackerSort || { key: "", dir: "asc" };
        if (cur.key !== key) state.trackerSort = { key, dir: "asc" };
        else if (cur.dir === "asc") state.trackerSort = { key, dir: "desc" };
        else state.trackerSort = { key: "", dir: "asc" };
        renderTracker();
      });
    });

    $("community-include-overdue-brokers").addEventListener("change", updateCommunityStatsPreview);
    $("copy-community-stats-btn").addEventListener("click", () => {
      copyText(buildCommunityStatsMarkdown(), "Anonymized summary copied — inspect before posting to GitHub.");
    });

    $("tracker-select-all").addEventListener("change", (e) => {
      const filter = $("tracker-status-filter").value;
      const rows = filter ? state.requests.filter((r) => r.status === filter) : state.requests;
      rows.forEach((r) => {
        if (e.target.checked) state.trackerSelected.add(r.id);
        else state.trackerSelected.delete(r.id);
      });
      renderTracker();
    });

    $("tracker-clear-selection-btn").addEventListener("click", () => {
      state.trackerSelected.clear();
      renderTracker();
    });

    $("tracker-bulk-apply-btn").addEventListener("click", () => {
      const targetStatus = $("tracker-bulk-status-select").value;
      const selected = state.requests.filter((r) => state.trackerSelected.has(r.id));
      if (!selected.length) return;
      let updated = 0;
      let skipped = 0;
      selected.forEach((r) => {
        const res = applySingleTransition(r, targetStatus, "Bulk status update.");
        if (res.ok) updated += 1;
        else skipped += 1;
      });
      persistRequests();
      renderBrokerSelector();
      renderTracker();
      const skipMsg = skipped ? ` (${skipped} skipped — invalid transition)` : "";
      showToast(`Updated ${updated} request(s) to ${targetStatus.replace(/_/g, " ")}${skipMsg}.`, updated === 0 && skipped > 0);
    });

    $("tracker-bulk-mailmerge-btn").addEventListener("click", () => {
      const selected = state.requests.filter((r) => state.trackerSelected.has(r.id));
      exportMailMergeCsv(selected);
    });

    $("tracker-bulk-delete-btn").addEventListener("click", () => {
      const count = state.trackerSelected.size;
      if (!count) return;
      if (!window.confirm(`Delete ${count} selected request(s) from your local tracker?`)) return;
      state.requests = state.requests.filter((r) => !state.trackerSelected.has(r.id));
      state.trackerSelected.clear();
      persistRequests();
      renderBrokerSelector();
      renderTracker();
      showToast(`Deleted ${count} request(s).`);
    });

    $("export-mailmerge-btn").addEventListener("click", () => {
      const filter = $("tracker-status-filter").value;
      const rows = state.trackerSelected.size
        ? state.requests.filter((r) => state.trackerSelected.has(r.id))
        : (filter ? state.requests.filter((r) => r.status === filter) : state.requests);
      exportMailMergeCsv(rows);
    });

    $("export-backup-btn").addEventListener("click", () => {
      const payload = JSON.stringify({
        schema_version: 2,
        exported_at: new Date().toISOString(),
        profile: state.profile,
        requests: state.requests,
        brokers: state.brokers,
        exposures: state.exposures,
      }, null, 2);
      triggerDownload(`vcdpa-drop-backup-${todayIso()}.json`, payload, "application/json");
      showToast("Local backup exported.");
    });

    $("import-backup-input").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (Array.isArray(data.brokers)) mergeBrokersIntoStore(data.brokers);
        if (data.exposures && typeof data.exposures === "object" && !Array.isArray(data.exposures)) {
          state.exposures = { ...state.exposures, ...data.exposures };
          persistExposures();
        }
        if (Array.isArray(data.requests)) {
          state.requests = data.requests;
          persistRequests();
        }
        if (data.profile && typeof data.profile === "object") {
          state.profile = { ...DEFAULT_PROFILE, ...data.profile };
          persistProfile();
          populateProfileInputs();
        }
        renderBrokerSelector();
        updateLivePreview();
        renderTracker();
        showToast("Backup restored into local browser storage.");
      } catch (err) {
        showToast(`Invalid backup file: ${err.message}`, true);
      }
      e.target.value = "";
    });

    $("modal-close-btn").addEventListener("click", () => $("request-modal").classList.add("hidden"));
    $("modal-backdrop").addEventListener("click", () => $("request-modal").classList.add("hidden"));
  }

  // ── Interactive Clickthrough Walkthrough ────────────────────────────

  const ONBOARD_TOUR_STEPS = [
    {
      title: "How vcdpa-drop Works (100% Local)",
      body: "Welcome! Virginia's VCDPA gives you enforceable rights to delete, opt out, and appeal — but without a state DROP portal or authorized-agent mandate. This tool prepares consumer-originated requests straight from your browser with zero accounts and zero network uploads.",
      tip: "Everything stays in browser storage. Use the arrows or press Esc anytime.",
      view: "imports",
      getTarget: () => null,
    },
    {
      title: "Import or Paste Your Broker List",
      body: "Drag in a CA CPPA CSV, an Optery/markramm JSON file, or paste LLM-converted JSON directly here. As soon as one or more brokers are loaded, the full 1-2-3 Request Generator opens automatically.",
      tip: "Just exploring? Click 'Try with 6 Demo Brokers' to preview the full workflow without uploading anything.",
      view: "imports",
      getTarget: () => document.querySelector("#hero-dropzone"),
    },
    {
      title: "Download Vetted Lists or Convert an Exposure Scan",
      body: "Grab the official CA CPPA Data Broker Registry CSV (recommended primary seed), optional community JSON directories, or run a free exposure scan (e.g. Kanary, Optery) and click 'Preview LLM Prompt' to convert it into drop-in JSON.",
      tip: "Skip DOB during scans and redact your personal info before pasting into any external LLM.",
      view: "imports",
      getTarget: () => document.querySelector(".hero-guide-card"),
    },
    {
      title: "Track 45/60-Day Deadlines & Export AG Packets",
      body: "Every request you send enters this local tracker. Advance statuses, enforce VCDPA's single +45-day extension, export JSON backups, and generate Virginia Attorney General complaint packets (.md / .json).",
      tip: "Once you import brokers, click 'Step-by-Step Guide' again for the full 7-step generator walkthrough.",
      view: "tracker",
      getTarget: () => document.querySelector(".tracker-toolbar"),
    },
  ];

  const WORKSPACE_TOUR_STEPS = [
    {
      title: "How vcdpa-drop Works (100% Local)",
      body: "Welcome! Virginia's VCDPA gives you enforceable rights to delete, opt out, and appeal — but without a state DROP portal or authorized-agent mandate. This tool prepares consumer-originated requests straight from your browser with zero accounts and zero network uploads.",
      tip: "Everything you enter stays in browser memory / localStorage. Use the arrows or press Esc anytime.",
      view: "generator",
      getTarget: () => null,
    },
    {
      title: "Seed Brokers or Import an Exposure Scan",
      body: "Instead of blasting 500+ brokers blindly, start with a vetted CA CPPA CSV export or a free exposure scan (such as Kanary or Optery Basic) in Data & Imports so you only contact brokers that actually hold your data.",
      tip: "Skip DOB during scans and redact your personal info before pasting the report into an LLM using 'Preview LLM Prompt'.",
      view: "imports",
      getTarget: () => document.querySelector("#import-details"),
      prepare: () => { $("import-details").open = true; },
    },
    {
      title: "Triage Matches & Collapse Parent Clusters",
      body: "Review each broker hit: mark real matches as Confirmed (tagging exposed field types + evidence notes), and mark wrong-person hits as False Positive so the Batch Queue skips them automatically.",
      tip: "Many people-search sites are white-label clones. Click 'Jump to Parent' to suppress an entire cluster in one request.",
      view: "generator",
      getTarget: () => document.querySelector("#selected-broker-card"),
    },
    {
      title: "Required Field: Full Name",
      body: "Enter the name you want deleted or opted out. Data brokers use this alongside your city/state to locate the matching record and verify it belongs to you.",
      tip: "Match the name shown on your exposure report — you can omit middle names or suffixes unless needed.",
      view: "generator",
      getTarget: () => document.querySelector("#profile-name"),
    },
    {
      title: "Required Field: Your Email Address",
      body: "Brokers need a working email address to send verification confirmations, status updates, or written denial explanations under Va. Code § 59.1-577(B)–(C).",
      tip: "If you use +alias (enabled below), your primary address is automatically wrapped in a broker-specific tag — or paste a random masked email on the next step.",
      view: "generator",
      getTarget: () => document.querySelector("#profile-email"),
    },
    {
      title: "Required Fields: City & State (VA)",
      body: "Virginia's VCDPA applies exclusively to Virginia residents (State = VA). Providing your city helps brokers disambiguate same-name records without exposing your full street address.",
      tip: "ZIP is optional and Street Address, Phone, and DOB are tucked inside Fine-Tuning — leave them blank unless a broker specifically asks.",
      view: "generator",
      getTarget: () => document.querySelector("#profile-city").closest(".row-3"),
    },
    {
      title: "Protect Your Primary Email with Per-Broker Aliases",
      body: "Pick ONE sender email strategy: +alias (automatic tag on your email), Domain (a catch-all domain you own like privacy.yourdomain.com), Masked (paste a random 1Password/Fastmail/Proton alias), or Primary (triggers a warning).",
      tip: "Check the live sender address preview directly underneath to confirm exactly what 'From:' address appears in your notice.",
      view: "generator",
      getTarget: () => document.querySelector("#alias-mode-group"),
    },
    {
      title: "Choose Notice Type & Statutory Rights",
      body: "Pick Initial (45d) for a new deletion + opt-out request, Overdue for Day-46+ follow-ups, Appeal (60d) after a denial under § 59.1-577(C), or AG Packet to prepare a Virginia Attorney General complaint.",
      tip: "For Initial requests, 'Delete + Opt-Out' exercises both § 59.1-577(A)(3) (including third-party suppression) and (A)(5).",
      view: "generator",
      getTarget: () => document.querySelector("#notice-mode-group"),
    },
    {
      title: "Inspect the Live Preview & Statutory Clocks",
      body: "Your notice updates instantaneously on every keystroke, citing Va. Code § 59.1-577(A)(3) (including the third-party suppression pathway) and (A)(5). Switch modes above to preview Overdue Follow-Ups, 60-day Appeals, or VA AG Packets.",
      tip: "Watch the amber box for disclosure-paradox warnings before sending.",
      view: "generator",
      getTarget: () => document.querySelector(".preview-card"),
    },
    {
      title: "Send Directly & Log Confirmation Details",
      body: "Because Virginia has no authorized-agent mandate, send from your own mail app ('Open Mail App' or download .eml) — or open the broker's web opt-out portal and paste the confirmation reference inside Fine-Tuning.",
      tip: "Click 'Save to Tracker' to start logging the request and audit trail locally.",
      view: "generator",
      getTarget: () => document.querySelector("#save-tracker-btn"),
    },
    {
      title: "Track 45/60-Day Deadlines & File AG Complaints",
      body: "Use Tracked Requests to advance statuses, enforce VCDPA's single +45-day extension, and export complete Virginia Attorney General complaint packets (.md / .json) with your chronological audit trail and confirmed exposure evidence.",
      tip: "Export a JSON backup regularly so your audit log stays safe across browsers or devices.",
      view: "tracker",
      getTarget: () => document.querySelector(".tracker-toolbar"),
    },
  ];

  const tourState = { active: false, index: 0, steps: ONBOARD_TOUR_STEPS };

  function markTourSeen() {
    try {
      localStorage.setItem(STORAGE_KEYS.tourSeen, "1");
    } catch {
      /* ignore */
    }
  }

  function hasSeenTour() {
    try {
      return localStorage.getItem(STORAGE_KEYS.tourSeen) === "1";
    } catch {
      return true;
    }
  }

  function positionTourPopover(targetEl) {
    const spotlight = $("tour-spotlight");
    const backdrop = $("tour-backdrop");
    const popover = $("tour-popover");

    if (!targetEl) {
      spotlight.classList.add("hidden");
      backdrop.classList.remove("spotlight-active");
      popover.classList.add("centered");
      popover.style.top = "";
      popover.style.left = "";
      return;
    }

    const rect = targetEl.getBoundingClientRect();
    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    backdrop.classList.add("spotlight-active");
    spotlight.classList.remove("hidden");
    spotlight.style.top = `${Math.max(4, rect.top - pad)}px`;
    spotlight.style.left = `${Math.max(4, rect.left - pad)}px`;
    spotlight.style.width = `${Math.min(vw - 8, rect.width + pad * 2)}px`;
    spotlight.style.height = `${Math.min(vh - 8, rect.height + pad * 2)}px`;

    popover.classList.remove("centered");
    const popRect = popover.getBoundingClientRect();
    const margin = 14;
    let top = rect.bottom + margin;
    let left = rect.left;

    // Prefer right side on wide desktop if target is tall/narrow
    if (rect.height > vh * 0.55 && vw > 860 && rect.right + popRect.width + 24 < vw) {
      top = Math.max(20, Math.min(rect.top + 12, vh - popRect.height - 16));
      left = rect.right + margin + 6;
    } else if (top + popRect.height > vh - 12) {
      top = Math.max(12, rect.top - popRect.height - margin);
    }
    if (left + popRect.width > vw - 12) left = vw - popRect.width - 12;
    if (left < 12) left = 12;
    if (top + popRect.height > vh - 12) top = Math.max(12, vh - popRect.height - 12);

    popover.style.top = `${Math.round(top)}px`;
    popover.style.left = `${Math.round(left)}px`;
  }

  function renderTourStep() {
    const steps = tourState.steps;
    const step = steps[tourState.index];
    if (!step) return;

    if (step.view && state.activeView !== step.view) switchView(step.view);
    if (typeof step.prepare === "function") step.prepare();

    $("tour-step-counter").textContent = `Step ${tourState.index + 1} of ${steps.length}`;
    $("tour-title").textContent = step.title;
    $("tour-body").textContent = step.body;

    const tipEl = $("tour-tip");
    if (step.tip) {
      tipEl.textContent = `Tip: ${step.tip}`;
      tipEl.classList.remove("hidden");
    } else {
      tipEl.classList.add("hidden");
    }

    $("tour-prev-btn").disabled = tourState.index === 0;
    $("tour-next-btn").textContent = tourState.index === steps.length - 1 ? "Finish ✓" : "Next →";

    const dots = $("tour-dots");
    dots.innerHTML = "";
    steps.forEach((_, idx) => {
      dots.appendChild(el("button", {
        type: "button",
        class: `tour-dot${idx === tourState.index ? " active" : ""}`,
        "aria-label": `Go to step ${idx + 1}`,
        onclick: () => {
          tourState.index = idx;
          renderTourStep();
        },
      }));
    });

    const target = typeof step.getTarget === "function" ? step.getTarget() : null;
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      requestAnimationFrame(() => positionTourPopover(target));
      setTimeout(() => { if (tourState.active) positionTourPopover(target); }, 260);
    } else {
      positionTourPopover(null);
    }
  }

  function startTour(index = 0) {
    if (state.identityCollapsed) {
      state.identityCollapsed = false;
      syncIdentityCollapseUi();
    }
    tourState.steps = state.brokers.length ? WORKSPACE_TOUR_STEPS : ONBOARD_TOUR_STEPS;
    tourState.active = true;
    tourState.index = Math.min(index, tourState.steps.length - 1);
    $("tour-layer").classList.remove("hidden");
    renderTourStep();
  }

  function closeTour() {
    tourState.active = false;
    $("tour-layer").classList.add("hidden");
    $("tour-spotlight").classList.add("hidden");
    if (!state.brokers.length) {
      /* empty hero is visible in Data & Imports */
    }
    markTourSeen();
  }

  function syncResetConfirmState() {
    const anyChecked = [
      "reset-opt-brokers",
      "reset-opt-exposures",
      "reset-opt-requests",
      "reset-opt-profile",
      "reset-opt-ui",
    ].some((id) => $(id).checked);
    $("reset-confirm-btn").disabled = !anyChecked;
  }

  function openResetModal() {
    $("reset-count-brokers").textContent = `${state.brokers.length} broker${state.brokers.length === 1 ? "" : "s"}`;
    const expCount = Object.values(state.exposures).filter((e) => e && (e.status !== "unreviewed" || e.evidence_note || e.profile_url || (e.exposed_fields || []).length)).length;
    $("reset-count-exposures").textContent = `${expCount} record${expCount === 1 ? "" : "s"}`;
    $("reset-count-requests").textContent = `${state.requests.length} request${state.requests.length === 1 ? "" : "s"}`;
    const hasProfile = Boolean(state.profile.full_name || state.profile.email || state.profile.city || state.profile.sender_email_override || state.profile.alias_domain);
    $("reset-count-profile").textContent = hasProfile ? "Saved profile & alias settings present" : "Currently empty";

    $("reset-opt-brokers").checked = state.brokers.length > 0;
    $("reset-opt-exposures").checked = expCount > 0;
    $("reset-opt-requests").checked = false;
    $("reset-opt-profile").checked = false;
    $("reset-opt-ui").checked = false;
    syncResetConfirmState();
    $("reset-modal").classList.remove("hidden");
  }

  function closeResetModal() {
    $("reset-modal").classList.add("hidden");
  }

  function applySelectiveReset(e) {
    e.preventDefault();
    const doBrokers = $("reset-opt-brokers").checked;
    const doExposures = $("reset-opt-exposures").checked;
    const doRequests = $("reset-opt-requests").checked;
    const doProfile = $("reset-opt-profile").checked;
    const doUi = $("reset-opt-ui").checked;
    const cleared = [];

    const safeRemove = (key) => { try { localStorage.removeItem(key); } catch { /* ignore */ } };

    if (doBrokers) {
      safeRemove(STORAGE_KEYS.brokers);
      safeRemove(STORAGE_KEYS.imports);
      state.importHistory = [];
      renderImports();
      state.brokers = [];
      state.selectedBrokerSlug = "";
      state.activeFilter = "all";
      state.searchQuery = "";
      state.batchSelected.clear();
      $("broker-search-input").value = "";
      $("paste-import-textarea").value = "";
      $("hero-paste-textarea").value = "";
      $("import-status-box").classList.add("hidden");
      $("hero-status-box").classList.add("hidden");
      cleared.push("brokers");
    }
    if (doExposures) {
      safeRemove(STORAGE_KEYS.exposures);
      state.exposures = {};
      cleared.push("triage");
    }
    if (doRequests) {
      safeRemove(STORAGE_KEYS.requests);
      state.requests = [];
      state.trackerSelected.clear();
      $("request-modal").classList.add("hidden");
      cleared.push("requests");
    }
    if (doProfile) {
      safeRemove(STORAGE_KEYS.profile);
      state.profile = { ...DEFAULT_PROFILE };
      state.noticeMode = "initial";
      state.requestType = "delete_and_opt_out";
      state.requestDate = todayIso();
      state.exportFormat = "eml";
      state.agFormat = "md";
      $("appeal-reason").value = "";
      $("portal-submission-ref").value = "";
      $("portal-inline-ref").value = "";
      $("tracker-note").value = "";
      populateProfileInputs();
      cleared.push("profile");
    }
    if (doUi) {
      safeRemove(STORAGE_KEYS.tourSeen);
      safeRemove(STORAGE_KEYS.overviewOpen);
      safeRemove(STORAGE_KEYS.hb638Dismissed);
      safeRemove(STORAGE_KEYS.cwsDismissed);
      $("overview-banner").open = true;
      $("hb638-banner").classList.remove("hidden");
      updateCwsBannerVisibility();
      cleared.push("preferences");
    }

    if (!cleared.length) return;
    emitBridgeEvent("vcdpa-drop:reset", { cleared });
    closeResetModal();
    updateTrackerBadge();
    renderBrokerSelector();
    renderTracker();
    updateLivePreview();
    if (doBrokers) switchView("imports");
    showToast(`Cleared: ${cleared.join(", ")}.`);
  }

  // ── Boot ────────────────────────────────────────────────────────────

  loadLocalState();
  populateProfileInputs();
  wireEvents();

  const overviewBanner = $("overview-banner");
  try {
    const savedOpen = localStorage.getItem(STORAGE_KEYS.overviewOpen);
    if (savedOpen === "0") overviewBanner.open = false;
  } catch { /* ignore */ }
  overviewBanner.addEventListener("toggle", () => {
    try {
      localStorage.setItem(STORAGE_KEYS.overviewOpen, overviewBanner.open ? "1" : "0");
    } catch { /* ignore */ }
  });

  const hb638Banner = $("hb638-banner");
  try {
    if (localStorage.getItem(STORAGE_KEYS.hb638Dismissed) === "1") hb638Banner.classList.add("hidden");
  } catch { /* ignore */ }
  $("dismiss-hb638-banner-btn").addEventListener("click", () => {
    hb638Banner.classList.add("hidden");
    try { localStorage.setItem(STORAGE_KEYS.hb638Dismissed, "1"); } catch { /* ignore */ }
  });

  function isDesktopChromiumBrowser() {
    const uaData = navigator.userAgentData;
    if (uaData) {
      if (uaData.mobile) return false;
      if (Array.isArray(uaData.brands) && uaData.brands.some((b) => /Chrom(e|ium)|Edge|Brave|Opera/i.test(b.brand))) {
        return true;
      }
    }
    const ua = navigator.userAgent || "";
    if (/Mobile|Android|iPhone|iPad|iPod|Firefox|FxiOS/i.test(ua)) return false;
    return /Chrome|Chromium|Edg|Brave|OPR/i.test(ua);
  }

  function updateCwsBannerVisibility() {
    const banner = $("cws-promo-banner");
    if (!banner) return;
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(STORAGE_KEYS.cwsDismissed) === "1";
    } catch { /* ignore */ }
    const installed = document.documentElement.dataset.vcdpaDropExtension === "1";
    banner.classList.toggle("hidden", dismissed || installed || !isDesktopChromiumBrowser());
  }

  updateCwsBannerVisibility();
  window.addEventListener("vcdpa-drop:extension-ready", updateCwsBannerVisibility);
  $("dismiss-cws-banner-btn").addEventListener("click", () => {
    $("cws-promo-banner").classList.add("hidden");
    try { localStorage.setItem(STORAGE_KEYS.cwsDismissed, "1"); } catch { /* ignore */ }
  });

  let hb638BodyEdited = false;

  function buildHb638Body(nameVal, cityVal) {
    const signName = (nameVal || "").trim() || "[Your Name]";
    const signLoc = (cityVal || "").trim() || "[City, VA]";
    return [
      "Hello,",
      "",
      "As a Virginia resident, I am writing to ask for your support of HB 638 (data broker registry, continued to the 2027 General Assembly session) and future legislation establishing a single centralized deletion and opt-out portal similar to California's DROP program (https://privacy.ca.gov/drop/).",
      "",
      "Today, Virginians have enforceable deletion and opt-out rights under the VCDPA (Va. Code § 59.1-575 et seq.), but must track and email dozens of individual data brokers separately. A state registry and centralized DROP portal would make those existing rights practical for everyday families.",
      "",
      "Thank you for your time and consideration.",
      "",
      "Sincerely,",
      signName,
      signLoc,
    ].join("\n");
  }

  function syncHb638Mailto() {
    const to = $("hb638-to").value.trim();
    const subject = $("hb638-subject").value;
    const body = $("hb638-body").value;
    $("hb638-mailto-btn").href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  function openHb638Modal() {
    hb638BodyEdited = false;
    const loc = [state.profile.city, state.profile.state || "VA"].filter(Boolean).join(", ");
    const fullLoc = state.profile.zip_code ? `${loc} ${state.profile.zip_code}`.trim() : loc;
    $("hb638-name").value = state.profile.full_name || "";
    $("hb638-city").value = state.profile.city ? fullLoc : "";
    $("hb638-subject").value = "Please support HB 638 and a Virginia DROP data broker deletion portal";
    $("hb638-body").value = buildHb638Body($("hb638-name").value, $("hb638-city").value);
    syncHb638Mailto();
    $("hb638-modal").classList.remove("hidden");
  }

  function closeHb638Modal() {
    $("hb638-modal").classList.add("hidden");
  }

  $("open-hb638-email-btn").addEventListener("click", openHb638Modal);
  $("hb638-modal-close-btn").addEventListener("click", closeHb638Modal);
  $("hb638-modal-backdrop").addEventListener("click", closeHb638Modal);
  $("hb638-body").addEventListener("input", () => {
    hb638BodyEdited = true;
    syncHb638Mailto();
  });
  ["hb638-name", "hb638-city"].forEach((id) => {
    $(id).addEventListener("input", () => {
      if (!hb638BodyEdited) {
        $("hb638-body").value = buildHb638Body($("hb638-name").value, $("hb638-city").value);
      }
      syncHb638Mailto();
    });
  });
  $("hb638-to").addEventListener("input", syncHb638Mailto);
  $("hb638-subject").addEventListener("input", syncHb638Mailto);
  function validateHb638() {
    if (!($("hb638-name").value || "").trim()) {
      showToast("Please enter your name.", true);
      $("hb638-name").focus();
      return false;
    }
    if (!($("hb638-city").value || "").trim()) {
      showToast("Please enter your city/locality.", true);
      $("hb638-city").focus();
      return false;
    }
    return true;
  }

  $("hb638-mailto-btn").addEventListener("click", (e) => {
    if (!validateHb638()) e.preventDefault();
  });
  $("hb638-copy-btn").addEventListener("click", () => {
    if (!validateHb638()) return;
    copyText(`Subject: ${$("hb638-subject").value}\n\n${$("hb638-body").value}`, "Legislator email copied to clipboard.");
  });

  $("start-tour-btn").addEventListener("click", () => startTour(0));
  $("toast-close-btn").addEventListener("click", () => {
    clearTimeout(toastTimer);
    $("toast").classList.add("hidden");
  });
  $("topbar-reset-app-btn").addEventListener("click", openResetModal);
  $("tracker-reset-app-btn").addEventListener("click", openResetModal);
  $("footer-reset-app-btn").addEventListener("click", openResetModal);
  $("reset-modal-close-btn").addEventListener("click", closeResetModal);
  $("reset-modal-backdrop").addEventListener("click", closeResetModal);
  $("reset-cancel-btn").addEventListener("click", closeResetModal);
  $("reset-form").addEventListener("submit", applySelectiveReset);
  ["reset-opt-brokers", "reset-opt-exposures", "reset-opt-requests", "reset-opt-profile", "reset-opt-ui"].forEach((id) => {
    $(id).addEventListener("change", syncResetConfirmState);
  });
  $("reset-select-all-btn").addEventListener("click", () => {
    ["reset-opt-brokers", "reset-opt-exposures", "reset-opt-requests", "reset-opt-profile", "reset-opt-ui"].forEach((id) => { $(id).checked = true; });
    syncResetConfirmState();
  });
  $("reset-select-none-btn").addEventListener("click", () => {
    ["reset-opt-brokers", "reset-opt-exposures", "reset-opt-requests", "reset-opt-profile", "reset-opt-ui"].forEach((id) => { $(id).checked = false; });
    syncResetConfirmState();
  });
  $("tour-close-btn").addEventListener("click", closeTour);
  $("tour-skip-btn").addEventListener("click", closeTour);
  $("tour-backdrop").addEventListener("click", closeTour);
  $("tour-prev-btn").addEventListener("click", () => {
    if (tourState.index > 0) {
      tourState.index -= 1;
      renderTourStep();
    }
  });
  $("tour-next-btn").addEventListener("click", () => {
    if (tourState.index < tourState.steps.length - 1) {
      tourState.index += 1;
      renderTourStep();
    } else {
      switchView(state.brokers.length ? "generator" : "imports");
      closeTour();
    }
  });
  window.addEventListener("resize", () => {
    if (!tourState.active) return;
    const step = tourState.steps[tourState.index];
    positionTourPopover(step && typeof step.getTarget === "function" ? step.getTarget() : null);
  });
  window.addEventListener("scroll", () => {
    if (!tourState.active) return;
    const step = tourState.steps[tourState.index];
    positionTourPopover(step && typeof step.getTarget === "function" ? step.getTarget() : null);
  }, { passive: true });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("llm-prompt-modal").classList.contains("hidden")) {
      closeLlmPromptModal();
      return;
    }
    if (e.key === "Escape" && !$("hb638-modal").classList.contains("hidden")) {
      closeHb638Modal();
      return;
    }
    if (e.key === "Escape" && !$("reset-modal").classList.contains("hidden")) {
      closeResetModal();
      return;
    }
    if (!tourState.active) return;
    if (e.key === "Escape") closeTour();
    else if (e.key === "ArrowRight") {
      if (tourState.index < tourState.steps.length - 1) { tourState.index += 1; renderTourStep(); }
    } else if (e.key === "ArrowLeft") {
      if (tourState.index > 0) { tourState.index -= 1; renderTourStep(); }
    }
  });

  function syncFilterChipsUi() {
    document.querySelectorAll("#intake-chips .chip").forEach((c) => {
      c.classList.toggle("active", (c.dataset.filter || "all") === state.activeFilter);
    });
  }

  // On load, jump straight to Confirmed when there are untracked confirmed brokers
  if (state.brokers.some((b) => !getLatestRequestForBroker(b.slug) && getExposure(b.slug).status === "confirmed")) {
    state.activeFilter = "confirmed";
  }
  syncFilterChipsUi();
  if (isIdentityReady()) {
    state.identityCollapsed = true;
  }

  renderBrokerSelector();
  updateTrackerBadge();
  updateLivePreview();

  $("mobile-copy-link-btn").addEventListener("click", async () => {
    const ok = await copyText(window.location.href, "Link copied — open it on a computer when you're ready!");
    if (ok) {
      const btn = $("mobile-copy-link-btn");
      btn.textContent = "Link Copied!";
      setTimeout(() => { btn.textContent = "Copy Link for Later"; }, 1800);
    }
  });

  window.addEventListener("vcdpa-drop:external-update", () => {
    const storedExposures = safeJsonParse(localStorage.getItem(STORAGE_KEYS.exposures), null);
    if (storedExposures && typeof storedExposures === "object" && !Array.isArray(storedExposures)) {
      state.exposures = storedExposures;
    }
    const storedRequests = safeJsonParse(localStorage.getItem(STORAGE_KEYS.requests), null);
    if (Array.isArray(storedRequests)) {
      state.requests = storedRequests;
    }
    const storedProfile = safeJsonParse(localStorage.getItem(STORAGE_KEYS.profile), null);
    if (storedProfile && typeof storedProfile === "object" && !Array.isArray(storedProfile)) {
      state.profile = { ...state.profile, ...storedProfile };
      populateProfileInputs();
    }
    updateTrackerBadge();
    renderBrokerSelector();
    renderTracker();
    updateLivePreview();
  });

  const initHash = window.location.hash;
  if (initHash === "#tracker") {
    switchView("tracker");
  } else if (initHash === "#brokers") {
    switchView("directory");
  } else if (initHash === "#imports") {
    switchView("imports");
  } else if (initHash === "#generator") {
    switchView("generator");
  } else if (!state.brokers.length) {
    switchView("imports");
  } else if (state.requests.length > 0) {
    switchView("tracker");
  } else {
    switchView("generator");
  }
  window.addEventListener("hashchange", () => {
    const h = window.location.hash;
    switchView(h === "#tracker" ? "tracker" : h === "#brokers" ? "directory" : h === "#imports" ? "imports" : "generator");
  });

  if (!hasSeenTour() && !window.matchMedia("(max-width: 768px)").matches) {
    setTimeout(() => startTour(0), 250);
  }
})();
