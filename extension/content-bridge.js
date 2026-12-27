(() => {
  "use strict";

  const KEYS = [
    "vcdpa_drop_brokers_v1",
    "vcdpa_drop_requests_v1",
    "vcdpa_drop_profile_v1",
    "vcdpa_drop_exposures_v1",
  ];

  function safeParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function applyOpToLocalStorage(op) {
    if (!op || !op.type) return false;
    if (op.type === "set_profile_url" && op.slug) {
      const exposures = safeParse(localStorage.getItem("vcdpa_drop_exposures_v1"), {});
      const cur = exposures[op.slug] || {
        broker_slug: op.slug,
        status: "unreviewed",
        discovery_source: "",
        discovered_at: "",
        exposed_fields: [],
        evidence_note: "",
        profile_url: "",
      };
      exposures[op.slug] = { ...cur, broker_slug: op.slug, profile_url: op.profile_url || "" };
      localStorage.setItem("vcdpa_drop_exposures_v1", JSON.stringify(exposures));
      return true;
    }
    if (op.type === "set_strict_mode") {
      const profile = safeParse(localStorage.getItem("vcdpa_drop_profile_v1"), {});
      profile.strict_optional_fields = op.strict !== false;
      localStorage.setItem("vcdpa_drop_profile_v1", JSON.stringify(profile));
      return true;
    }
    if (op.type === "log_portal_sent" && op.request) {
      const requests = safeParse(localStorage.getItem("vcdpa_drop_requests_v1"), []);
      const maxId = requests.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
      const nextReq = { ...op.request, id: maxId + 1 };
      requests.unshift(nextReq);
      localStorage.setItem("vcdpa_drop_requests_v1", JSON.stringify(requests));
      return true;
    }
    if (op.type === "transition_request" && op.requestId && op.newStatus) {
      const requests = safeParse(localStorage.getItem("vcdpa_drop_requests_v1"), []);
      const req = requests.find((r) => Number(r.id) === Number(op.requestId));
      if (!req) return false;
      const nowIso = new Date().toISOString();
      const nowDate = nowIso.slice(0, 10);
      const addDays = (iso, days) => {
        const d = new Date(`${iso}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + days);
        return d.toISOString().slice(0, 10);
      };
      if (op.newStatus === "sent" && !req.sent_at) {
        req.sent_at = nowIso;
        req.due_date = addDays(nowDate, 45);
      } else if (op.newStatus === "extended_45d") {
        if (req.extended) return false;
        if (!req.sent_at) req.sent_at = nowIso;
        req.extended = true;
        req.due_date = addDays(req.sent_at.slice(0, 10), 90);
      } else if (op.newStatus === "appealed") {
        req.appeal_sent_at = nowIso;
        req.appeal_due_date = addDays(nowDate, 60);
      }
      const prev = req.status;
      req.status = op.newStatus;
      req.events = [...(req.events || []), {
        timestamp: nowIso,
        event_type: "status_change",
        from_status: prev,
        to_status: op.newStatus,
        note: String(op.note || "").trim(),
      }];
      localStorage.setItem("vcdpa_drop_requests_v1", JSON.stringify(requests));
      return true;
    }
    if (op.type === "undo_request_status" && op.requestId) {
      const requests = safeParse(localStorage.getItem("vcdpa_drop_requests_v1"), []);
      const req = requests.find((r) => Number(r.id) === Number(op.requestId));
      if (!req || !Array.isArray(req.events) || req.events.length <= 1) return false;
      const last = req.events[req.events.length - 1];
      if (!last?.from_status) return false;
      if (req.status === "extended_45d" && req.sent_at) {
        req.extended = false;
        const d = new Date(`${req.sent_at.slice(0, 10)}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 45);
        req.due_date = d.toISOString().slice(0, 10);
      } else if (req.status === "appealed") {
        delete req.appeal_sent_at;
        delete req.appeal_due_date;
      }
      req.status = last.from_status;
      req.events = req.events.slice(0, -1);
      localStorage.setItem("vcdpa_drop_requests_v1", JSON.stringify(requests));
      return true;
    }
    if (op.type === "reset_request" && op.requestId) {
      const requests = safeParse(localStorage.getItem("vcdpa_drop_requests_v1"), []).filter(
        (r) => Number(r.id) !== Number(op.requestId)
      );
      localStorage.setItem("vcdpa_drop_requests_v1", JSON.stringify(requests));
      return true;
    }
    return false;
  }

  async function flushPendingOps(notifyPage) {
    const { pendingOps = [] } = await chrome.storage.local.get("pendingOps");
    if (!pendingOps.length) return false;
    let changed = false;
    for (const op of pendingOps) {
      if (applyOpToLocalStorage(op)) changed = true;
    }
    await chrome.storage.local.set({ pendingOps: [] });
    if (changed && notifyPage) {
      window.dispatchEvent(new CustomEvent("vcdpa-drop:external-update"));
    }
    return changed;
  }

  async function snapshotToExtension() {
    const payload = { lastSyncAt: new Date().toISOString() };
    for (const k of KEYS) {
      const raw = localStorage.getItem(k);
      if (raw !== null) {
        payload[k] = safeParse(raw, k === "vcdpa_drop_exposures_v1" || k === "vcdpa_drop_profile_v1" ? {} : []);
      }
    }
    await chrome.storage.local.set(payload);
  }

  async function init() {
    await flushPendingOps(true);
    await snapshotToExtension();
  }

  init();

  window.addEventListener("vcdpa-drop:state-changed", async (e) => {
    const key = e?.detail?.key;
    if (!key || !KEYS.includes(key)) {
      await snapshotToExtension();
      return;
    }
    const raw = localStorage.getItem(key);
    await chrome.storage.local.set({
      [key]: safeParse(raw, key === "vcdpa_drop_exposures_v1" || key === "vcdpa_drop_profile_v1" ? {} : []),
      lastSyncAt: new Date().toISOString(),
    });
  });

  window.addEventListener("vcdpa-drop:reset", async (e) => {
    const cleared = e?.detail?.cleared || [];
    const toRemove = ["pendingOps"];
    if (cleared.includes("brokers")) toRemove.push("vcdpa_drop_brokers_v1");
    if (cleared.includes("triage")) toRemove.push("vcdpa_drop_exposures_v1");
    if (cleared.includes("requests")) toRemove.push("vcdpa_drop_requests_v1");
    if (cleared.includes("profile")) toRemove.push("vcdpa_drop_profile_v1");
    await chrome.storage.local.remove(toRemove);
    await chrome.storage.local.set({ lastSyncAt: new Date().toISOString() });
  });

  window.addEventListener("storage", async (e) => {
    if (!e.key || KEYS.includes(e.key)) {
      await snapshotToExtension();
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "apply_pending_ops") {
      flushPendingOps(true).then(() => snapshotToExtension()).then(() => sendResponse({ ok: true }));
      return true;
    }
    return false;
  });

  document.documentElement.dataset.vcdpaDropExtension = "1";
  window.dispatchEvent(new CustomEvent("vcdpa-drop:extension-ready"));
})();
