(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const state = {
    brokers: [],
    profile: {},
    exposures: {},
    requests: [],
    lastSyncAt: "",
    selectedSlug: "",
    activeFilter: "confirmed",
    filterInitialized: false,
    searchQuery: "",
  };

  function normDomain(urlOrDomain) {
    try {
      const u = new URL(urlOrDomain.includes("://") ? urlOrDomain : `https://${urlOrDomain}`);
      return u.hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      return "";
    }
  }

  function buildSenderEmail(profile, broker) {
    const mode = profile.alias_mode || "plus";
    const slug = broker ? broker.slug : "broker";
    const withPlus = (addr) => {
      if (!addr || !addr.includes("@")) return addr || "";
      const [local, host] = addr.split("@");
      return `${local.split("+")[0]}+vcdpa-drop-${slug.slice(0, 24)}@${host}`;
    };
    if (mode === "override") {
      const base = (profile.sender_email_override || "").trim() || (profile.email || "").trim();
      return profile.override_plus_alias ? withPlus(base) : base;
    }
    if (mode === "domain") {
      const dom = (profile.alias_domain || "").trim().replace(/^@/, "").toLowerCase();
      return dom ? `vcdpa-${slug.slice(0, 32)}@${dom}` : (profile.email || "").trim();
    }
    if (mode === "plus") return withPlus((profile.email || "").trim());
    return (profile.email || "").trim();
  }

  function resolveIncludedFields(broker) {
    const p = state.profile || {};
    const exp = state.exposures[broker.slug] || { status: "unreviewed", exposed_fields: [] };
    const isConfirmed = exp.status === "confirmed";
    const exposed = new Set(isConfirmed ? (exp.exposed_fields || []) : []);
    const strict = p.strict_optional_fields !== false;
    const senderEmail = buildSenderEmail(p, broker);

    const checkOpt = (val, key) => {
      const raw = (val || "").trim();
      return { raw, included: Boolean(raw) && (!strict || exposed.has(key)) };
    };

    const street = checkOpt(p.street_address, "street_address");
    const phone = checkOpt(p.phone, "phone");
    const dob = checkOpt(p.date_of_birth, "dob");
    const rawRecEmails = (p.record_emails || "")
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter((s) => s && s.toLowerCase() !== senderEmail.toLowerCase());
    const recEmails = { raw: rawRecEmails.join(", "), included: rawRecEmails.length > 0 && (!strict || exposed.has("email")) };
    const hiddenCount = [street, phone, dob, recEmails].filter((f) => Boolean(f.raw) && !f.included).length;

    return {
      strict,
      hiddenCount,
      name: (p.full_name || "").trim(),
      email: senderEmail,
      city: (p.city || "").trim(),
      state: (p.state || "VA").trim().toUpperCase(),
      zip: (p.zip_code || "").trim(),
      street: street.included ? street.raw : "",
      phone: phone.included ? phone.raw : "",
      dob: dob.included ? dob.raw : "",
      recordEmails: recEmails.included ? recEmails.raw : "",
      profileUrl: exp.status !== "false_positive" ? (exp.profile_url || "") : "",
    };
  }

  function buildNotice(broker, f) {
    const name = f.name || "[Your Full Name]";
    const loc = [f.street, f.city, f.state || "VA", f.zip].filter(Boolean).join(", ");
    const idLines = [
      `- Full Name: ${name}`,
      `- Contact / Request Email: ${f.email || "(add email)"}`,
    ];
    if (f.recordEmails) idLines.push(`- Email(s) to Search & Delete: ${f.recordEmails}`);
    idLines.push(`- Residence: ${loc || "Virginia"}`);
    if (f.phone) idLines.push(`- Phone: ${f.phone}`);
    if (f.dob) idLines.push(`- Date of Birth: ${f.dob}`);
    if (f.profileUrl) idLines.push(`- Listing / Profile URL: ${f.profileUrl}`);

    const subject = `VCDPA Privacy Deletion & Opt-Out Request — ${name} (Virginia Resident)`;
    const body =
      `To the Privacy Team at ${broker.name},\n\n` +
      `I am a Virginia resident submitting this authenticated consumer request directly on my own ` +
      `behalf pursuant to the Virginia Consumer Data Protection Act (VCDPA), Va. Code § 59.1-575 et seq.\n\n` +
      `Please fulfill the following request(s):\n\n` +
      `1. Right to Delete (Va. Code § 59.1-577(A)(3)): Please delete all personal data you hold ` +
      `that was provided by or obtained about me. If your organization obtained my personal data ` +
      `from a source other than directly from me, please satisfy this request by (a) retaining a ` +
      `record of this deletion request and the minimum data necessary solely to ensure my personal ` +
      `data remains deleted and not using that retained data for any other purpose, or (b) opting ` +
      `me out of processing my personal data for any non-exempt purpose. Please apply this ` +
      `suppression against future third-party data refreshes, acquisitions, or re-ingestion so ` +
      `my record is not re-added after deletion.\n\n` +
      `2. Right to Opt Out (Va. Code § 59.1-577(A)(5)): Please opt me out of the processing of ` +
      `my personal data for (a) targeted advertising, (b) the sale of personal data, and ` +
      `(c) profiling in furtherance of decisions that produce legal or similarly significant effects concerning me.\n\n` +
      `Identifying details to locate my records (please do not use this information for any ` +
      `purpose other than authenticating and fulfilling this request):\n` +
      idLines.join("\n") +
      `\n\nPlease respond in writing without undue delay and within 45 days of receipt as required ` +
      `by Va. Code § 59.1-577(B)(1).\n\n` +
      `Sincerely,\n${name}\n${f.email || ""}\n`;
    return { subject, body };
  }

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

  function getLatestRequest(slug) {
    let best = null;
    for (const r of state.requests) {
      if (r.broker_slug !== slug) continue;
      if (!best || Number(r.id) > Number(best.id)) best = r;
    }
    return best;
  }

  function isTracked(slug) {
    return Boolean(getLatestRequest(slug));
  }

  function pickNextBrokerSlug(excludeSlug = "") {
    const candidates = state.brokers
      .filter((b) => b.slug !== excludeSlug)
      .filter((b) => !isTracked(b.slug))
      .filter((b) => (state.exposures[b.slug]?.status || "unreviewed") !== "false_positive")
      .filter((b) => Boolean(b.suppression_portal_url || b.opt_out_url || b.dsar_portal_url))
      .sort((a, b) => {
        const ac = state.exposures[a.slug]?.status === "confirmed" ? 0 : 1;
        const bc = state.exposures[b.slug]?.status === "confirmed" ? 0 : 1;
        if (ac !== bc) return ac - bc;
        return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
      });
    return candidates[0]?.slug || state.brokers[0]?.slug || "";
  }

  const SHARED_PORTAL_HOSTS = new Set([
    "submit-irm.trustarc.com",
    "preferences-mgr.trustarc.com",
    "consent.trustarc.com",
    "privacy.truste.com",
    "privacyportal.onetrust.com",
    "privacyportal-de.onetrust.com",
    "app.onetrust.com",
  ]);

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
    const hosts = [b.website, b.opt_out_url, b.suppression_portal_url, b.dsar_portal_url]
      .filter(Boolean)
      .map(normDomain);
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
      if (state.exposures[other.slug]?.status === "false_positive") continue;
      let confidence = "";
      if ((parentSlug && (other.slug === parentSlug || other.parent_controller_slug === parentSlug)) || other.parent_controller_slug === broker.slug) {
        confidence = "high";
      } else if (cluster && getBrokerClusterInfo(other)?.key === cluster.key) {
        confidence = "high";
      } else if (email && String(other.privacy_email || "").trim().toLowerCase() === email) {
        confidence = "high";
      } else if (addr && normMailingAddr(other.mailing_address) === addr) {
        confidence = "high";
      } else if (portalKey && normPortalPathUrl(other.suppression_portal_url || other.opt_out_url || other.dsar_portal_url) === portalKey) {
        confidence = "high";
      } else if (distPath && getDistinctiveOptOutPath(other.suppression_portal_url || other.opt_out_url || other.dsar_portal_url) === distPath) {
        confidence = "medium";
      }
      if (confidence) matches.push({ broker: other, confidence });
    }
    return matches;
  }

  function getSiblingBrokers(broker) {
    return getSiblingMatches(broker).map((m) => m.broker);
  }

  function getSharedPortalHosts() {
    const shared = new Set(SHARED_PORTAL_HOSTS);
    const hostCounts = new Map();
    for (const b of state.brokers) {
      const seen = new Set(
        [b.suppression_portal_url, b.opt_out_url, b.dsar_portal_url]
          .map(normDomain)
          .filter(Boolean)
      );
      for (const h of seen) {
        hostCounts.set(h, (hostCounts.get(h) || 0) + 1);
      }
    }
    for (const [h, count] of hostCounts.entries()) {
      if (count >= 2) shared.add(h);
    }
    return shared;
  }

  async function matchActiveTabBroker() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const rawUrl = tab?.url || "";
      const tabHost = rawUrl ? normDomain(rawUrl) : "";
      if (!tabHost) return { broker: null, tabHost: "" };

      const sharedHosts = getSharedPortalHosts();
      let best = null;
      let bestScore = 0;
      const tabNoQuery = rawUrl.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();

      for (const b of state.brokers) {
        let score = 0;
        for (const portal of [b.suppression_portal_url, b.opt_out_url, b.dsar_portal_url].filter(Boolean)) {
          const pNoQuery = portal.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();
          const pHost = normDomain(portal);
          if (pNoQuery && (tabNoQuery === pNoQuery || tabNoQuery.startsWith(`${pNoQuery}/`))) {
            score = Math.max(score, 3);
          } else if (pHost && !sharedHosts.has(pHost) && (tabHost === pHost || tabHost.endsWith(`.${pHost}`))) {
            score = Math.max(score, 2);
          }
        }
        const wHost = b.website ? normDomain(b.website) : "";
        if (wHost && !sharedHosts.has(wHost) && (tabHost === wHost || tabHost.endsWith(`.${wHost}`))) {
          score = Math.max(score, 1);
        }
        if (score > 0) {
          const isConfirmed = (state.exposures[b.slug]?.status || "unreviewed") === "confirmed";
          if (isConfirmed) score += 0.5;
          if (!isTracked(b.slug)) score += 0.1;
        }
        if (score > bestScore) {
          bestScore = score;
          best = b;
        }
      }
      if (best) return { broker: best, tabHost, confidence: "high", isShared: sharedHosts.has(tabHost) };

      // Domain didn't give a high-confidence match; try passive page-content heuristic if host access is already granted
      const guessed = await guessBrokerFromPage(tab, tabHost);
      if (guessed) return { broker: guessed, tabHost, confidence: "medium", isShared: sharedHosts.has(tabHost) };

      return { broker: null, tabHost, confidence: "low", isShared: sharedHosts.has(tabHost) };
    } catch {
      return { broker: null, tabHost: "", confidence: "low", isShared: false };
    }
  }

  async function guessBrokerFromPage(tab, tabHost) {
    if (!tab?.id || !tab?.url || !/^https?:\/\//i.test(tab.url)) return null;
    if (tabHost === "erikwebb.net" || tabHost === "127.0.0.1" || tabHost === "localhost") return null;
    try {
      const originPattern = `${new URL(tab.url).origin}/*`;
      const hasPerm = await chrome.permissions.contains({ origins: [originPattern] });
      if (!hasPerm) return null;

      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: false },
        func: () => {
          const headings = Array.from(document.querySelectorAll("h1, h2, img[alt]"))
            .slice(0, 12)
            .map((n) => (n.tagName === "IMG" ? n.getAttribute("alt") : n.textContent) || "")
            .join(" ");
          const body = (document.body?.innerText || "").slice(0, 2500);
          return `${document.title || ""} ${headings} ${body}`.toLowerCase();
        },
      });
      if (!result) return null;

      let best = null;
      let bestScore = 0;
      for (const b of state.brokers) {
        let s = 0;
        const wDomain = b.website ? normDomain(b.website) : "";
        if (wDomain && wDomain.length >= 5 && result.includes(wDomain)) {
          s += 5;
        }
        const cleanName = String(b.name || "").trim().toLowerCase().replace(/\s+(llc|inc\.?|corp\.?|co\.?)$/i, "").trim();
        if (cleanName.length >= 4 && result.includes(cleanName)) {
          s += 3;
        }
        if (s > 0 && (state.exposures[b.slug]?.status || "unreviewed") === "confirmed") {
          s += 1;
        }
        if (s > bestScore) {
          bestScore = s;
          best = b;
        }
      }
      return bestScore >= 3 ? best : null;
    } catch {
      return null;
    }
  }

  function getAttentionReason(slug) {
    const req = getLatestRequest(slug);
    if (!req || !req.status) return null;
    const todayMs = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const parseDay = (v) => {
      const s = String(v || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
      const ms = Date.parse(`${s}T00:00:00Z`);
      return Number.isFinite(ms) ? ms : null;
    };
    if (["sent", "awaiting_verification", "extended_45d", "appealed"].includes(req.status)) {
      const targetMs = parseDay(req.status === "appealed" ? (req.appeal_due_date || req.due_date) : req.due_date);
      if (targetMs !== null && targetMs - todayMs <= 3 * 86400000) return "due";
      return null;
    }
    if (req.status === "fulfilled" || req.status === "suppressed") {
      const events = Array.isArray(req.events) ? req.events : [];
      let resolvedMs = null;
      for (let i = events.length - 1; i >= 0; i -= 1) {
        if (events[i]?.to_status === "fulfilled" || events[i]?.to_status === "suppressed") {
          resolvedMs = parseDay(events[i].timestamp);
          if (resolvedMs !== null) break;
        }
      }
      if (resolvedMs === null) resolvedMs = parseDay(req.resolved_at || req.sent_at);
      if (resolvedMs !== null && todayMs - resolvedMs >= 90 * 86400000) return "recheck";
    }
    return null;
  }

  function getFilteredBrokers() {
    const q = (state.searchQuery || "").trim().toLowerCase();
    return state.brokers.filter((b) => {
      const status = state.exposures[b.slug]?.status || "unreviewed";
      if (state.activeFilter === "confirmed" && status !== "confirmed") return false;
      if (state.activeFilter === "attention" && !getAttentionReason(b.slug)) return false;
      if (state.activeFilter === "not_started" && isTracked(b.slug)) return false;
      if (q) {
        const hay = `${b.name} ${b.website || ""} ${b.opt_out_url || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderFilterCounts() {
    const confirmedCount = state.brokers.filter((b) => (state.exposures[b.slug]?.status || "unreviewed") === "confirmed").length;
    let dueCount = 0;
    let recheckCount = 0;
    for (const b of state.brokers) {
      const reason = getAttentionReason(b.slug);
      if (reason === "due") dueCount += 1;
      else if (reason === "recheck") recheckCount += 1;
    }
    const attentionCount = dueCount + recheckCount;
    const notStartedCount = state.brokers.filter((b) => !isTracked(b.slug)).length;
    if (state.activeFilter === "attention" && attentionCount === 0) {
      state.activeFilter = confirmedCount > 0 ? "confirmed" : "all";
    }
    $("fcount-confirmed").textContent = `(${confirmedCount})`;
    $("fcount-attention").textContent = `(${attentionCount})`;
    $("fcount-not-started").textContent = `(${notStartedCount})`;
    $("fcount-all").textContent = `(${state.brokers.length})`;
    const attentionBtn = document.querySelector('#ext-filter-chips .fchip[data-filter="attention"]');
    if (attentionBtn) attentionBtn.classList.toggle("hidden", attentionCount === 0);
    const attentionBanner = $("attention-banner");
    if (attentionBanner) {
      attentionBanner.classList.toggle("hidden", attentionCount === 0);
      attentionBanner.classList.toggle("is-recheck-only", attentionCount > 0 && dueCount === 0);
      if (attentionCount > 0) {
        $("attention-title").textContent = `${attentionCount} ${attentionCount === 1 ? "broker needs" : "brokers need"} attention`;
        const parts = [];
        if (dueCount > 0) parts.push(`${dueCount} due/overdue`);
        if (recheckCount > 0) parts.push(`${recheckCount} 90-day re-check`);
        $("attention-detail").textContent = parts.join(" · ");
      }
    }
    document.querySelectorAll("#ext-filter-chips .fchip").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.filter === state.activeFilter);
    });
  }

  function renderBrokerSelect(selectedSlug) {
    renderFilterCounts();
    const sel = $("broker-select");
    sel.innerHTML = "";
    const filtered = getFilteredBrokers();
    if (!filtered.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No matching brokers — try All or clear search";
      sel.appendChild(opt);
      return;
    }
    const groups = [
      { label: "Confirmed (Not Started)", items: [] },
      { label: "Other (Not Started)", items: [] },
      { label: "Tracked", items: [] },
    ];
    for (const b of filtered) {
      if (isTracked(b.slug)) groups[2].items.push(b);
      else if ((state.exposures[b.slug]?.status || "unreviewed") === "confirmed") groups[0].items.push(b);
      else groups[1].items.push(b);
    }
    for (const g of groups) {
      if (!g.items.length) continue;
      g.items.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
      const og = document.createElement("optgroup");
      og.label = `${g.label} (${g.items.length})`;
      for (const b of g.items) {
        const opt = document.createElement("option");
        opt.value = b.slug;
        opt.textContent = b.name;
        if (b.slug === selectedSlug) opt.selected = true;
        og.appendChild(opt);
      }
      sel.appendChild(og);
    }
  }

  async function render(preserveSelection = false) {
    if (!state.brokers.length) {
      $("empty-state").classList.remove("hidden");
      $("broker-view").classList.add("hidden");
      $("sync-status").textContent = "Open vcdpa-drop tab to sync";
      return;
    }

    $("empty-state").classList.add("hidden");
    $("broker-view").classList.remove("hidden");
    $("sync-status").textContent = state.lastSyncAt
      ? `Auto-synced • ${state.brokers.length} brokers`
      : `${state.brokers.length} brokers`;

    if (!state.filterInitialized) {
      const hasConfirmed = state.brokers.some((b) => (state.exposures[b.slug]?.status || "unreviewed") === "confirmed");
      state.activeFilter = hasConfirmed ? "confirmed" : "all";
      state.filterInitialized = true;
    }

    const match = await matchActiveTabBroker();
    if (!preserveSelection && match.broker) {
      state.selectedSlug = match.broker.slug;
      if (!getFilteredBrokers().some((b) => b.slug === match.broker.slug)) {
        state.activeFilter = "all";
        if (state.searchQuery) {
          state.searchQuery = "";
          $("broker-search").value = "";
        }
      }
    }
    const visible = getFilteredBrokers();
    if (!state.selectedSlug || !visible.some((b) => b.slug === state.selectedSlug)) {
      state.selectedSlug = visible[0]?.slug || pickNextBrokerSlug();
    }

    renderBrokerSelect(state.selectedSlug);
    const broker = state.brokers.find((b) => b.slug === state.selectedSlug) || state.brokers[0];
    const resolved = resolveIncludedFields(broker);
    $("strict-badge").textContent = resolved.strict ? "Strict ON" : "Strict OFF";
    $("broker-name").textContent = broker.name;

    const isMatchedSelected = Boolean(match.broker && match.broker.slug === broker.slug);
    const isAppSite = !match.tabHost || match.tabHost === "erikwebb.net" || match.tabHost === "127.0.0.1" || match.tabHost === "localhost";
    const badgeEl = $("broker-match-badge");
    const mismatchEl = $("tab-mismatch-note");
    if (isMatchedSelected && match.confidence === "high") {
      badgeEl.textContent = "Matched Tab";
      badgeEl.className = "badge badge-ok";
      mismatchEl.classList.add("hidden");
    } else if (isMatchedSelected && match.confidence === "medium") {
      badgeEl.textContent = "Low Confidence";
      badgeEl.className = "badge badge-warn";
      mismatchEl.textContent = `Guessed "${broker.name}" from page text on ${match.tabHost} — verify the dropdown matches this form.`;
      mismatchEl.classList.remove("hidden");
    } else if (!isAppSite) {
      badgeEl.textContent = "Low Confidence";
      badgeEl.className = "badge badge-warn";
      mismatchEl.textContent = match.isShared
        ? `Shared portal (${match.tabHost}) — verify the dropdown matches this form.`
        : `Current tab (${match.tabHost}) didn't auto-match — verify the dropdown matches this form.`;
      mismatchEl.classList.remove("hidden");
    } else {
      badgeEl.textContent = "Queue";
      badgeEl.className = "badge";
      mismatchEl.classList.add("hidden");
    }

    const portalUrl = broker.suppression_portal_url || broker.opt_out_url || broker.dsar_portal_url;
    const portalLink = $("open-portal-link");
    if (portalUrl) {
      portalLink.href = portalUrl;
      portalLink.textContent = broker.suppression_portal_url ? "Open Suppression Center" : "Open Opt-Out Portal";
      portalLink.classList.remove("hidden");
    } else {
      portalLink.classList.add("hidden");
    }

    const notesEl = $("broker-notes");
    if ((broker.notes || "").trim()) {
      notesEl.textContent = broker.notes.trim();
      notesEl.classList.remove("hidden");
    } else {
      notesEl.classList.add("hidden");
    }

    const strictNote = $("strict-hidden-note");
    if (resolved.hiddenCount > 0) {
      strictNote.textContent = `Hid ${resolved.hiddenCount} unconfirmed`;
      strictNote.classList.remove("hidden");
    } else {
      strictNote.classList.add("hidden");
    }

    const chipsBox = $("chips");
    chipsBox.innerHTML = "";
    const chipItems = [
      ["Name", resolved.name],
      ["Email", resolved.email],
      ["City", resolved.city],
      ["ZIP", resolved.zip],
      ["Street", resolved.street],
      ["Phone", resolved.phone],
      ["DOB", resolved.dob],
      ["Record Email(s)", resolved.recordEmails],
      ["Profile URL", resolved.profileUrl],
    ].filter(([, val]) => Boolean(val));

    chipItems.forEach(([k, v]) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.title = `Copy ${k}: ${v}`;
      const kSpan = document.createElement("span");
      kSpan.className = "chip-k";
      kSpan.textContent = k;
      const vSpan = document.createElement("span");
      vSpan.className = "chip-v";
      vSpan.textContent = v;
      btn.append(kSpan, vSpan);
      btn.addEventListener("click", async () => {
        await navigator.clipboard.writeText(v);
        btn.classList.add("copied");
        vSpan.textContent = "✓ Copied";
        setTimeout(() => {
          btn.classList.remove("copied");
          vSpan.textContent = v;
        }, 1100);
      });
      chipsBox.appendChild(btn);
    });

    const notice = buildNotice(broker, resolved);
    $("request-body-preview").textContent = notice.body;

    // Render current tracked request status + allowed transitions
    const latestReq = getLatestRequest(broker.slug);
    const statusBanner = $("request-status-banner");
    const transRow = $("status-transition-row");
    const transSel = $("status-transition-select");
    const markBtn = $("mark-sent-btn");
    const cardTitle = $("submission-card-title");

    if (latestReq) {
      const pill = $("req-status-pill");
      pill.textContent = latestReq.status.replace(/_/g, " ");
      pill.className = ["fulfilled", "suppressed", "not_found"].includes(latestReq.status)
        ? "badge badge-ok"
        : ["overdue", "denied", "ag_complaint_filed"].includes(latestReq.status)
          ? "badge badge-red"
          : ["extended_45d", "awaiting_verification", "appealed"].includes(latestReq.status)
            ? "badge badge-warn"
            : latestReq.status === "sent"
              ? "badge badge-blue"
              : "badge";
      const due = latestReq.status === "appealed" ? latestReq.appeal_due_date : latestReq.due_date;
      const refPart = latestReq.portal_submission_ref ? ` • Ref: ${latestReq.portal_submission_ref}` : "";
      $("req-status-meta").textContent = `${due ? `Due ${due}` : "No clock"}${refPart}`;
      $("undo-status-btn").classList.toggle("hidden", !Array.isArray(latestReq.events) || latestReq.events.length <= 1);
      statusBanner.classList.remove("hidden");

      const allowed = ALLOWED_TRANSITIONS[latestReq.status] || [];
      transSel.innerHTML = "";
      if (allowed.length) {
        for (const st of allowed) {
          const opt = document.createElement("option");
          opt.value = st;
          opt.textContent = st === "fulfilled"
            ? "fulfilled (data deleted)"
            : st === "suppressed"
              ? "suppressed (hidden / opted out)"
              : st.replace(/_/g, " ");
          transSel.appendChild(opt);
        }
        transRow.classList.remove("hidden");
        cardTitle.textContent = "Update Request Status";
        $("ref-input").placeholder = "Optional note (confirmation #, outcome)...";
      } else {
        transRow.classList.add("hidden");
        cardTitle.textContent = "Request Complete";
      }
      markBtn.classList.add("hidden");
    } else {
      statusBanner.classList.add("hidden");
      transRow.classList.add("hidden");
      markBtn.classList.remove("hidden");
      cardTitle.textContent = "Log Portal Submission";
      $("ref-input").placeholder = "Confirmation / ticket # (optional)";
    }

    const cascadeLabel = $("ext-cascade-label");
    if (cascadeLabel) {
      const sibMatches = latestReq
        ? getSiblingMatches(broker).filter((m) => {
            const sr = getLatestRequest(m.broker.slug);
            return sr && (ALLOWED_TRANSITIONS[sr.status] || []).includes($("status-transition-select").value);
          })
        : getSiblingMatches(broker).filter((m) => !isTracked(m.broker.slug));
      if (sibMatches.length) {
        const names = sibMatches.slice(0, 3).map((m) => m.broker.name).join(", ");
        const extra = sibMatches.length > 3 ? ` (+${sibMatches.length - 3} more)` : "";
        const hasHigh = sibMatches.some((m) => m.confidence === "high");
        const confNote = hasHigh ? "high confidence" : "medium confidence — verify";
        $("ext-cascade-siblings").checked = hasHigh;
        $("ext-cascade-text").textContent = latestReq
          ? `Also update ${sibMatches.length} sibling(s) (${confNote}): ${names}${extra}`
          : `Also mark ${sibMatches.length} sibling(s) Sent (${confNote}): ${names}${extra}`;
        cascadeLabel.classList.remove("hidden");
      } else {
        cascadeLabel.classList.add("hidden");
      }
    }
  }

  async function loadFromStorage() {
    const data = await chrome.storage.local.get([
      "vcdpa_drop_brokers_v1",
      "vcdpa_drop_profile_v1",
      "vcdpa_drop_exposures_v1",
      "vcdpa_drop_requests_v1",
      "lastSyncAt",
    ]);
    state.brokers = Array.isArray(data.vcdpa_drop_brokers_v1) ? data.vcdpa_drop_brokers_v1 : [];
    state.profile = data.vcdpa_drop_profile_v1 || {};
    state.exposures = data.vcdpa_drop_exposures_v1 || {};
    state.requests = Array.isArray(data.vcdpa_drop_requests_v1) ? data.vcdpa_drop_requests_v1 : [];
    state.lastSyncAt = data.lastSyncAt || "";
    await render();
  }

  $("save-url-btn").addEventListener("click", async () => {
    const broker = state.brokers.find((b) => b.slug === state.selectedSlug);
    if (!broker) return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || !/^https?:\/\//i.test(tab.url)) {
      $("tab-action-status").textContent = "Open a broker listing page first.";
      return;
    }
    await chrome.runtime.sendMessage({
      type: "queue_op",
      op: { type: "set_profile_url", slug: broker.slug, profile_url: tab.url },
    });
    $("tab-action-status").textContent = `Saved Profile URL for ${broker.name} and synced.`;
  });

  async function ensureTabOriginPermission(tab) {
    if (!tab?.url || !/^https?:\/\//i.test(tab.url)) return false;
    const originPattern = `${new URL(tab.url).origin}/*`;
    const hasPerm = await chrome.permissions.contains({ origins: [originPattern] });
    if (hasPerm) return true;
    return await chrome.permissions.request({ origins: [originPattern] });
  }

  async function runScriptWithFallback(tabId, func, args = []) {
    try {
      return await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        args,
        func,
      });
    } catch {
      return await chrome.scripting.executeScript({
        target: { tabId, allFrames: false },
        args,
        func,
      });
    }
  }

  $("autofill-btn").addEventListener("click", async () => {
    const broker = state.brokers.find((b) => b.slug === state.selectedSlug);
    if (!broker) return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    const f = resolveIncludedFields(broker);
    const parts = (f.name || "").trim().split(/\s+/).filter(Boolean);
    const payload = {
      ...f,
      firstName: parts[0] || "",
      lastName: parts.length > 1 ? parts.slice(1).join(" ") : "",
    };
    try {
      await ensureTabOriginPermission(tab);
      const results = await runScriptWithFallback(
        tab.id,
        (fields) => {
          const setNativeValue = (el, val) => {
            const proto = el.tagName === "TEXTAREA"
              ? HTMLTextAreaElement.prototype
              : el.tagName === "SELECT"
                ? HTMLSelectElement.prototype
                : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
            if (setter) setter.call(el, val);
            else el.value = val;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          };

          const getHint = (el) => {
            const chunks = [
              el.name || "",
              el.id || "",
              el.placeholder || "",
              el.getAttribute("autocomplete") || "",
              el.getAttribute("aria-label") || "",
            ];
            if (el.id) {
              try {
                const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
                if (lbl) chunks.push(lbl.textContent || "");
              } catch { /* ignore */ }
            }
            const wrap = el.closest("label");
            if (wrap) chunks.push(wrap.textContent || "");
            const labelledBy = el.getAttribute("aria-labelledby");
            if (labelledBy) {
              for (const lid of labelledBy.split(/\s+/)) {
                const node = document.getElementById(lid);
                if (node) chunks.push(node.textContent || "");
              }
            }
            return chunks.join(" ").replace(/\s+/g, " ").trim();
          };

          const matchers = [
            { val: fields.profileUrl, re: /profile.*url|listing.*url|record.*url|url.*remove/i },
            { val: fields.email, re: /\b(e-?mail|email\s*address)\b/i },
            { val: fields.firstName, re: /\b(first\s*name|given\s*name|fname|given-name)\b/i },
            { val: fields.lastName, re: /\b(last\s*name|family\s*name|surname|lname|family-name)\b/i },
            { val: fields.name, re: /\b(full\s*name|your\s*name|consumer\s*name|name)\b/i },
            { val: fields.phone, re: /\b(phone|telephone|mobile|tel)\b/i },
            { val: fields.street, re: /\b(street|address\s*line|mailing\s*address|street\s*address)\b/i },
            { val: fields.city, re: /\b(city|town|locality)\b/i },
            { val: fields.state, re: /\b(state|province|region)\b/i },
            { val: fields.zip, re: /\b(zip|postal\s*code|postcode)\b/i },
          ];

          let filled = 0;
          for (const el of document.querySelectorAll("input, textarea, select")) {
            if (el.disabled || el.readOnly) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) continue;
            const type = (el.type || "").toLowerCase();
            if (["hidden", "submit", "button", "checkbox", "radio", "file", "password"].includes(type)) continue;
            const hint = getHint(el);
            if (!hint) continue;

            for (const m of matchers) {
              if (!m.val || !m.re.test(hint)) continue;
              if (el.tagName === "SELECT") {
                const target = m.val.toLowerCase();
                const opt = Array.from(el.options).find((o) =>
                  o.value.toLowerCase() === target ||
                  o.text.trim().toLowerCase() === target ||
                  (target === "va" && o.text.trim().toLowerCase() === "virginia")
                );
                if (opt) {
                  setNativeValue(el, opt.value);
                  filled += 1;
                }
              } else {
                el.focus();
                setNativeValue(el, m.val);
                el.dispatchEvent(new Event("blur", { bubbles: true }));
                filled += 1;
              }
              break;
            }
          }
          return filled;
        },
        [payload]
      );
      const total = results.reduce((sum, r) => sum + (Number(r.result) || 0), 0);
      $("tab-action-status").textContent = total
        ? `Filled ${total} matching field(s). Complete CAPTCHA & Submit manually.`
        : "No matching visible inputs found (some portals use custom shadow DOM or require clicking into the form first).";
    } catch (err) {
      $("tab-action-status").textContent = `Could not access active tab (${err?.message || "click extension icon on the broker tab first"}).`;
    }
  });

  $("mark-sent-btn").addEventListener("click", async () => {
    const broker = state.brokers.find((b) => b.slug === state.selectedSlug);
    if (!broker) return;
    const ref = ($("ref-input").value || "").trim();
    const nowIso = new Date().toISOString();
    const due = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);
    const senderEmail = buildSenderEmail(state.profile, broker);
    const notice = buildNotice(broker, resolveIncludedFields(broker));
    const req = {
      broker_slug: broker.slug,
      broker_name: broker.name,
      broker_snapshot: { ...broker },
      request_type: "delete_and_opt_out",
      status: "sent",
      channel: "web_form",
      portal_submission_ref: ref,
      sender_email: senderEmail,
      recipient: broker.privacy_email || "",
      subject: notice.subject,
      body: notice.body,
      created_at: nowIso,
      sent_at: nowIso,
      due_date: due,
      extended: false,
      appeal_sent_at: null,
      appeal_due_date: null,
      events: [
        { timestamp: nowIso, event_type: "created", from_status: "", to_status: "draft", note: "Logged via Virginia VCDPA Deletion & Opt-Out Companion." },
        { timestamp: nowIso, event_type: "status_change", from_status: "draft", to_status: "sent", note: ref ? `Submitted via web portal (ref: ${ref})` : "Submitted via web portal" },
      ],
    };
    await chrome.runtime.sendMessage({ type: "queue_op", op: { type: "log_portal_sent", request: req } });

    let sibCount = 0;
    const cascadeChk = $("ext-cascade-siblings");
    if (cascadeChk && !$("ext-cascade-label").classList.contains("hidden") && cascadeChk.checked) {
      const untrackedSiblings = getSiblingBrokers(broker).filter((s) => !isTracked(s.slug));
      for (const sib of untrackedSiblings) {
        const sibResolved = resolveIncludedFields(sib);
        const sibNotice = buildNotice(sib, sibResolved);
        const sibSender = buildSenderEmail(sib);
        const sibReq = {
          broker_slug: sib.slug,
          broker_name: sib.name,
          broker_snapshot: { ...sib },
          request_type: "deletion_and_opt_out",
          status: "sent",
          channel: "web_form",
          portal_submission_ref: ref,
          sender_email: sibSender,
          recipient: sib.privacy_email || "",
          subject: sibNotice.subject,
          body: sibNotice.body,
          created_at: nowIso,
          sent_at: nowIso,
          due_date: due,
          extended: false,
          appeal_sent_at: null,
          appeal_due_date: null,
          events: [
            { timestamp: nowIso, event_type: "created", from_status: "", to_status: "draft", note: `Shared opt-out via ${broker.name}` },
            { timestamp: nowIso, event_type: "status_change", from_status: "draft", to_status: "sent", note: `Shared opt-out via ${broker.name}${ref ? ` (ref: ${ref})` : ""}` },
          ],
        };
        await chrome.runtime.sendMessage({ type: "queue_op", op: { type: "log_portal_sent", request: sibReq } });
        sibCount += 1;
      }
    }

    $("ref-input").value = "";
    $("tab-action-status").textContent = `Logged ${broker.name}${sibCount ? ` (+${sibCount} sibling(s))` : ""} as sent (due ${due}).`;
    await loadFromStorage();
    await render(true);
  });

  $("update-status-btn").addEventListener("click", async () => {
    const broker = state.brokers.find((b) => b.slug === state.selectedSlug);
    if (!broker) return;
    const req = getLatestRequest(broker.slug);
    const newStatus = $("status-transition-select").value;
    if (!req || !newStatus) return;
    const note = ($("ref-input").value || "").trim();
    await chrome.runtime.sendMessage({
      type: "queue_op",
      op: { type: "transition_request", requestId: req.id, newStatus, note },
    });

    let sibCount = 0;
    const cascadeChk = $("ext-cascade-siblings");
    if (cascadeChk && !$("ext-cascade-label").classList.contains("hidden") && cascadeChk.checked) {
      for (const sib of getSiblingBrokers(broker)) {
        const sr = getLatestRequest(sib.slug);
        if (sr && (ALLOWED_TRANSITIONS[sr.status] || []).includes(newStatus)) {
          await chrome.runtime.sendMessage({
            type: "queue_op",
            op: { type: "transition_request", requestId: sr.id, newStatus, note: note || `Shared opt-out via ${broker.name}` },
          });
          sibCount += 1;
        }
      }
    }

    $("ref-input").value = "";
    $("tab-action-status").textContent = `Updated ${broker.name}${sibCount ? ` (+${sibCount} sibling(s))` : ""} to ${newStatus.replace(/_/g, " ")}.`;
    await loadFromStorage();
    await render(true);
  });

  $("undo-status-btn").addEventListener("click", async () => {
    const broker = state.brokers.find((b) => b.slug === state.selectedSlug);
    if (!broker) return;
    const req = getLatestRequest(broker.slug);
    if (!req) return;
    await chrome.runtime.sendMessage({
      type: "queue_op",
      op: { type: "undo_request_status", requestId: req.id },
    });
    $("tab-action-status").textContent = `Undid last status change for ${broker.name}.`;
    await loadFromStorage();
    await render(true);
  });

  $("reset-status-btn").addEventListener("click", async () => {
    const broker = state.brokers.find((b) => b.slug === state.selectedSlug);
    if (!broker) return;
    const req = getLatestRequest(broker.slug);
    if (!req) return;
    await chrome.runtime.sendMessage({
      type: "queue_op",
      op: { type: "reset_request", requestId: req.id },
    });
    $("tab-action-status").textContent = `Reset ${broker.name} back to Not Started.`;
    await loadFromStorage();
    await render(true);
  });

  document.querySelectorAll("#ext-filter-chips .fchip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeFilter = btn.dataset.filter || "all";
      render(true);
    });
  });

  $("attention-review-btn").addEventListener("click", () => {
    state.activeFilter = "attention";
    render(true);
  });

  $("broker-search").addEventListener("input", (e) => {
    state.searchQuery = e.target.value || "";
    render(true);
  });

  $("broker-select").addEventListener("change", (e) => {
    state.selectedSlug = e.target.value;
    render(true);
  });

  $("detect-ref-btn").addEventListener("click", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    try {
      await ensureTabOriginPermission(tab);
      const [{ result }] = await runScriptWithFallback(
        tab.id,
        () => {
          const text = (document.body?.innerText || "").slice(0, 12000);
          const m = text.match(/(?:confirmation|ticket|reference|request|tracking|case)\s*(?:number|no\.?|id|#)?\s*[:#]?\s*([A-Z0-9][A-Z0-9\-]{3,24})/i);
          return m ? m[1] : "";
        }
      );
      if (result) {
        $("ref-input").value = result;
        $("tab-action-status").textContent = `Detected ref: ${result}`;
      } else {
        $("tab-action-status").textContent = "No confirmation # found on page.";
      }
    } catch {
      $("tab-action-status").textContent = "Cannot scan this page (check activeTab).";
    }
  });

  async function flashBtnCopy(btnId, text, origLabel) {
    await navigator.clipboard.writeText(text);
    const btn = $(btnId);
    btn.textContent = "✓ Copied";
    setTimeout(() => { btn.textContent = origLabel; }, 1100);
  }

  $("hide-panel-btn")?.addEventListener("click", () => {
    window.close();
  });

  $("open-webapp-btn")?.addEventListener("click", async (e) => {
    e.preventDefault();
    try {
      const existing = await chrome.tabs.query({
        url: ["https://www.erikwebb.net/vcdpa-drop/*", "http://127.0.0.1/*", "http://localhost/*"],
      });
      if (existing.length && existing[0]?.id) {
        await chrome.tabs.update(existing[0].id, { active: true });
        if (existing[0].windowId) {
          await chrome.windows.update(existing[0].windowId, { focused: true }).catch(() => {});
        }
        return;
      }
      await chrome.tabs.create({ url: "https://www.erikwebb.net/vcdpa-drop/" });
    } catch {
      window.open("https://www.erikwebb.net/vcdpa-drop/", "_blank", "noopener,noreferrer");
    }
  });

  $("copy-subject-btn").addEventListener("click", async () => {
    const broker = state.brokers.find((b) => b.slug === state.selectedSlug);
    if (!broker) return;
    const notice = buildNotice(broker, resolveIncludedFields(broker));
    await flashBtnCopy("copy-subject-btn", notice.subject, "Copy Subject");
  });

  $("copy-body-btn").addEventListener("click", async () => {
    const broker = state.brokers.find((b) => b.slug === state.selectedSlug);
    if (!broker) return;
    const notice = buildNotice(broker, resolveIncludedFields(broker));
    await flashBtnCopy("copy-body-btn", notice.body, "Copy Body");
  });

  async function openPortalUrlInTab(portalUrl, brokerName) {
    if (!portalUrl || !/^https?:\/\//i.test(portalUrl)) return;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const tabHost = tab?.url ? normDomain(tab.url) : "";
      const isAppTab = !tabHost || tabHost === "erikwebb.net" || tabHost === "127.0.0.1" || tabHost === "localhost";
      if (tab?.id && !isAppTab) {
        await chrome.tabs.update(tab.id, { url: portalUrl });
      } else {
        await chrome.tabs.create({ url: portalUrl });
      }
      $("tab-action-status").textContent = `Opened ${brokerName} portal.`;
    } catch {
      /* ignore tab navigation error */
    }
  }

  $("open-portal-link").addEventListener("click", async (e) => {
    e.preventDefault();
    const broker = state.brokers.find((b) => b.slug === state.selectedSlug);
    if (!broker) return;
    const portalUrl = broker.suppression_portal_url || broker.opt_out_url || broker.dsar_portal_url;
    await openPortalUrlInTab(portalUrl, broker.name);
  });

  $("next-broker-btn").addEventListener("click", async () => {
    const nextSlug = pickNextBrokerSlug(state.selectedSlug);
    state.selectedSlug = nextSlug;
    const nextBroker = state.brokers.find((b) => b.slug === nextSlug);
    await render(true);
    if (!nextBroker) return;

    const portalUrl = nextBroker.suppression_portal_url || nextBroker.opt_out_url || nextBroker.dsar_portal_url;
    await openPortalUrlInTab(portalUrl, nextBroker.name);
  });

  chrome.storage.onChanged.addListener(() => { loadFromStorage(); });
  chrome.tabs.onActivated.addListener(() => { render(); });
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (tab?.active && (changeInfo.url || changeInfo.status === "complete")) {
      render();
    }
  });
  loadFromStorage();
})();
