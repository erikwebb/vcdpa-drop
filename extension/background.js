"use strict";

const SITE_PATTERNS = [
  "https://www.erikwebb.net/vcdpa-drop/*",
  "http://127.0.0.1/*",
  "http://localhost/*",
];

function configureSidePanel() {
  if (chrome.sidePanel?.setOptions) {
    chrome.sidePanel.setOptions({ path: "sidepanel.html", enabled: true }).catch(() => {});
  }
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(configureSidePanel);
chrome.runtime.onStartup.addListener(configureSidePanel);
configureSidePanel();

async function notifyOpenSiteTabs() {
  const tabs = await chrome.tabs.query({ url: SITE_PATTERNS });
  await Promise.all(
    tabs.map((tab) =>
      chrome.tabs.sendMessage(tab.id, { type: "apply_pending_ops" }).catch(() => {})
    )
  );
}

function applyTransition(req, newStatus, note = "") {
  const nowIso = new Date().toISOString();
  const nowDate = nowIso.slice(0, 10);
  const addDays = (iso, days) => {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  if (newStatus === "sent" && !req.sent_at) {
    req.sent_at = nowIso;
    req.due_date = addDays(nowDate, 45);
  } else if (newStatus === "extended_45d") {
    if (req.extended) return false;
    if (!req.sent_at) req.sent_at = nowIso;
    req.extended = true;
    req.due_date = addDays(req.sent_at.slice(0, 10), 90);
  } else if (newStatus === "appealed") {
    req.appeal_sent_at = nowIso;
    req.appeal_due_date = addDays(nowDate, 60);
  }
  const prev = req.status;
  req.status = newStatus;
  req.events = [...(req.events || []), {
    timestamp: nowIso,
    event_type: "status_change",
    from_status: prev,
    to_status: newStatus,
    note: String(note || "").trim(),
  }];
  return true;
}

function applyOpToCachedStorage(data, op) {
  const next = {};
  if (op.type === "set_profile_url" && op.slug) {
    const exposures = { ...(data.vcdpa_drop_exposures_v1 || {}) };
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
    next.vcdpa_drop_exposures_v1 = exposures;
  } else if (op.type === "log_portal_sent" && op.request) {
    const requests = [...(data.vcdpa_drop_requests_v1 || [])];
    const maxId = requests.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
    requests.unshift({ ...op.request, id: maxId + 1 });
    next.vcdpa_drop_requests_v1 = requests;
  } else if (op.type === "transition_request" && op.requestId && op.newStatus) {
    const requests = (data.vcdpa_drop_requests_v1 || []).map((r) => ({ ...r }));
    const target = requests.find((r) => Number(r.id) === Number(op.requestId));
    if (target && applyTransition(target, op.newStatus, op.note || "")) {
      next.vcdpa_drop_requests_v1 = requests;
    }
  } else if (op.type === "undo_request_status" && op.requestId) {
    const requests = (data.vcdpa_drop_requests_v1 || []).map((r) => ({ ...r }));
    const target = requests.find((r) => Number(r.id) === Number(op.requestId));
    if (target && Array.isArray(target.events) && target.events.length > 1) {
      const last = target.events[target.events.length - 1];
      if (last?.from_status) {
        if (target.status === "extended_45d" && target.sent_at) {
          target.extended = false;
          const d = new Date(`${target.sent_at.slice(0, 10)}T12:00:00Z`);
          d.setUTCDate(d.getUTCDate() + 45);
          target.due_date = d.toISOString().slice(0, 10);
        } else if (target.status === "appealed") {
          delete target.appeal_sent_at;
          delete target.appeal_due_date;
        }
        target.status = last.from_status;
        target.events = target.events.slice(0, -1);
        next.vcdpa_drop_requests_v1 = requests;
      }
    }
  } else if (op.type === "reset_request" && op.requestId) {
    const requests = (data.vcdpa_drop_requests_v1 || []).filter(
      (r) => Number(r.id) !== Number(op.requestId)
    );
    next.vcdpa_drop_requests_v1 = requests;
  } else if (op.type === "set_strict_mode") {
    const profile = { ...(data.vcdpa_drop_profile_v1 || {}) };
    profile.strict_optional_fields = op.strict !== false;
    next.vcdpa_drop_profile_v1 = profile;
  }
  return next;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "queue_op" && msg.op) {
    (async () => {
      const data = await chrome.storage.local.get([
        "vcdpa_drop_exposures_v1",
        "vcdpa_drop_requests_v1",
        "vcdpa_drop_profile_v1",
        "pendingOps",
      ]);
      const updated = applyOpToCachedStorage(data, msg.op);
      const pendingOps = [...(data.pendingOps || []), msg.op];
      await chrome.storage.local.set({
        ...updated,
        pendingOps,
        lastSyncAt: new Date().toISOString(),
      });
      await notifyOpenSiteTabs();
      sendResponse({ ok: true });
    })();
    return true;
  }
  return false;
});
