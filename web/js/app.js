// app.js — FORGE frontend (vanilla JS, no build step).
// Talks only to this Worker's /api/* routes (same origin). The server is
// the source of truth: plan validation happens server-side (dry_run first,
// then save after the user confirms the preview). Weights are stored in lb
// in the DB; the kg/lb toggle only changes display and input.

import { validatePlanClient } from "./validate.js";
import { weeklySessions } from "./stats.js";
import { detectPlatform, installSteps, shouldShowInstallHint } from "./install.js";
import { exerciseTickPayloads, countDoneSets, isExerciseDone, prefillWeightLb } from "./tick.js";
import { howtoFor, stepsToText, parseStepsText } from "./howto.js";
import { FONT_SCALE_KEY, normalizeFontScale } from "./scale.js";
import { beginnerHintForUnit } from "./units.js";
import { initialDayKey } from "./nextday.js";
import {
  formatSetsReps,
  formatRest,
  modeLabel,
  muscleImageFor,
  muscleGroupFor,
  EXERCISE_SUGGESTIONS,
  buildImportPrompt,
} from "./planfmt.js";

const $ = (id) => document.getElementById(id);
const REST_PRESETS = [45, 60, 90, 120];
const KG_PER_LB = 0.45359237;
const TEMPLATES = [
  { id: "5", file: "/starter-plan.json", days: "5", name: "5-Day Split", sub: "Push · legs · cardio · pull · legs" },
  { id: "4", file: "/plan-4day.json", days: "4", name: "4-Day Split", sub: "2 upper · lower · cardio + core" },
  { id: "3", file: "/plan-3day.json", days: "3", name: "3-Day Split", sub: "Upper · lower · full body (+ sport days)" },
  { id: "2", file: "/plan-2day.json", days: "2", name: "2-Day Split", sub: "Full body A/B (+ sport days)" },
];

const state = {
  me: null,
  plan: null,
  slot: "5", // active day-split slot: "5" | "4" | "3" | "2"
  slots: [], // [{slot, name, has_plan}] from the server
  visits: new Map(), // date -> Set of kinds ("gym" | "activity")
  stats: null,
  recentDoneDays: [], // [{date, day_key}] newest first, from /api/me/stats
  dayKey: null,
  todaySets: new Map(), // "exercise|set_no" -> {weight, reps, done}
  editor: null,
  previewPlan: null,
  previewDayKey: null,
  calMonth: null, // Date at first of displayed month
  calSelected: null,
  progressCache: null, // { lifts: Map name -> rows, body: entries }
};

// ---------- units ----------
function unit() {
  try { return localStorage.getItem("forge_unit") === "kg" ? "kg" : "lb"; } catch { return "lb"; }
}
function setUnit(u) {
  try { localStorage.setItem("forge_unit", u); } catch { /* private mode */ }
  paintUnitToggle();
}
function lbToDisp(lb) { return unit() === "kg" ? lb * KG_PER_LB : lb; }
function dispToLb(v) { return unit() === "kg" ? v / KG_PER_LB : v; }
function fmtWeight(lb) {
  if (lb == null) return "–";
  return String(Math.round(lbToDisp(lb) * 10) / 10).replace(/\.0$/, "");
}
function paintUnitToggle() {
  document.querySelectorAll("#unittoggle button").forEach((b) => {
    b.classList.toggle("active", b.dataset.u === unit());
  });
}
$("unittoggle").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-u]");
  if (!b || b.dataset.u === unit()) return;
  setUnit(b.dataset.u);
  // The toggle lives in Settings now; weights convert when the tracker or
  // Progress re-renders on the way back (settings-back / ball). Re-render
  // here too in case a view is somehow already showing.
  if (state.plan && !$("view-tracker").classList.contains("hidden")) renderTracker(false);
  if (!$("view-progress").classList.contains("hidden")) renderProgress();
});

// ---------- text size / density (Settings) ----------
// The step lives on <html data-font-scale>; styles.css compresses (S) or
// enlarges (L) from there. index.html applies the saved step pre-paint.
function fontScale() {
  try { return normalizeFontScale(localStorage.getItem(FONT_SCALE_KEY)); }
  catch { return normalizeFontScale(document.documentElement.dataset.fontScale); }
}
function paintScaleToggle() {
  document.querySelectorAll("#scaletoggle button").forEach((b) => {
    b.classList.toggle("active", b.dataset.scale === fontScale());
  });
}
function applyFontScale(step) {
  const s = normalizeFontScale(step);
  document.documentElement.dataset.fontScale = s;
  try { localStorage.setItem(FONT_SCALE_KEY, s); } catch { /* private mode */ }
  paintScaleToggle();
}
$("scaletoggle").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-scale]");
  if (b) applyFontScale(b.dataset.scale);
});

// ---------- settings sheet ----------
let settingsReturn = "view-tracker";
$("settings-btn").addEventListener("click", () => {
  const current = ["view-tracker", "view-progress", "view-setup", "view-admin"]
    .find((v) => !$(v).classList.contains("hidden"));
  settingsReturn = current || (state.plan ? "view-tracker" : "view-setup");
  paintScaleToggle();
  paintUnitToggle();
  showOnly("view-settings");
});
$("settings-back").addEventListener("click", () => {
  showOnly(settingsReturn);
  // Pick up unit changes made in Settings.
  if (settingsReturn === "view-tracker" && state.plan) renderTracker(false);
  if (settingsReturn === "view-progress") renderProgress();
});
$("settings-feedback").addEventListener("click", () => openFeedback());
$("settings-edit-plan").addEventListener("click", () => {
  if (state.plan) openEditor(state.plan, state.slot);
  else showOnly("view-setup");
});

// ---------- dates ----------
function todayLocal(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function addDays(dateStr, n) {
  const d = new Date(dateStr + "T12:00:00");
  d.setDate(d.getDate() + n);
  return todayLocal(d);
}
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const WEEKDAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
function prettyDate(dateStr) {
  const d = new Date(dateStr + "T12:00:00");
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

// ---------- shell ----------
function showOnly(id) {
  for (const v of ["view-login", "view-setup", "view-tracker", "view-progress", "view-editor", "view-preview", "view-admin", "view-feedback", "view-settings"]) {
    $(v).classList.toggle("hidden", v !== id);
  }
  // Floating ball: tracker (tap = Progress) and Progress (tap = back to
  // training, draggable out of the way while scrolling). Other views clean.
  const ball = $("progress-ball");
  ball.classList.toggle("hidden", id !== "view-tracker" && id !== "view-progress");
  const onProgress = id === "view-progress";
  $("ball-icon-progress").classList.toggle("hidden", onProgress);
  $("ball-icon-back").classList.toggle("hidden", !onProgress);
  ball.setAttribute("aria-label", onProgress ? "Back to workout" : "Open progress");
  window.scrollTo({ top: 0 });
}
function showBanner(msg) {
  const b = $("banner");
  b.textContent = msg;
  b.classList.remove("hidden");
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, ok: res.ok, data };
}
let toastTimer = null;
function showToast(message, actionLabel, onAction, ms = 6000) {
  const t = $("toast");
  t.innerHTML = "";
  t.append(document.createTextNode(message));
  if (actionLabel) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = actionLabel;
    btn.onclick = () => { hideToast(); onAction && onAction(); };
    t.append(btn);
  }
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
}
function hideToast() {
  $("toast").classList.add("hidden");
  clearTimeout(toastTimer);
}
function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
}

// ---------- install hint ----------
// Phones only, browser only, until dismissed. Sits above every view so
// new users see it on the login screen and signed-in users keep seeing
// it until they install or dismiss.
let deferredInstallPrompt = null;
function initInstallHint() {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  let dismissed = false;
  try { dismissed = localStorage.getItem("forge_install_dismissed") === "1"; } catch { /* private mode */ }
  const platform = detectPlatform(navigator.userAgent, navigator.maxTouchPoints || 0);
  if (!shouldShowInstallHint({ platform, standalone, dismissed })) return;
  $("install-steps").textContent = installSteps(platform);
  $("install-hint").classList.remove("hidden");
  $("install-close").addEventListener("click", () => {
    try { localStorage.setItem("forge_install_dismissed", "1"); } catch { /* private mode */ }
    $("install-hint").classList.add("hidden");
  });
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $("install-steps").textContent = "One tap and FORGE lives on your home screen, full-screen like a native app.";
    $("install-btn").classList.remove("hidden");
  });
  $("install-btn").addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    if (outcome === "accepted") $("install-hint").classList.add("hidden");
  });
  window.addEventListener("appinstalled", () => $("install-hint").classList.add("hidden"));
}

// ---------- auth ----------
async function boot() {
  initInstallHint();
  paintUnitToggle();
  paintScaleToggle();
  renderTemplateList();
  try {
    const { status, data } = await api("/api/auth/me");
    if (status === 401) { showOnly("view-login"); return; }
    if (!data || !data.ok) throw new Error("auth check failed");
    state.me = { email: data.email, is_admin: data.is_admin === true };
    $("settings-email").textContent = data.email;
    $("user-box").classList.remove("hidden");
    // Admin entry point only exists for allowlisted emails; the stats
    // endpoint re-checks server-side regardless.
    $("admin-btn").classList.toggle("hidden", !state.me.is_admin);
    await loadPlanAndProgress();
  } catch {
    showBanner("Couldn't reach the workout server. Check your connection and reload — your plan is safe on the server.");
    showOnly("view-login");
  }
}

function mergeVisits(rows) {
  for (const r of rows || []) {
    if (!state.visits.has(r.date)) state.visits.set(r.date, new Set());
    state.visits.get(r.date).add(r.kind);
  }
}
async function fetchVisits(from, to) {
  const { data } = await api(`/api/me/visits?from=${from}&to=${to}`);
  if (data && data.ok) mergeVisits(data.visits);
  return data;
}

async function loadPlanAndProgress() {
  const [planRes, statsRes] = await Promise.all([api("/api/me/plan"), api("/api/me/stats")]);
  state.plan = planRes.data && planRes.data.ok ? planRes.data.plan : null;
  if (planRes.data && planRes.data.ok) {
    state.slot = planRes.data.active_slot || planRes.data.slot || "5";
    state.slots = planRes.data.slots || [];
  }
  state.stats = statsRes.data && statsRes.data.ok ? statsRes.data : null;
  state.recentDoneDays = (state.stats && state.stats.recent_done_days) || [];
  state.visits = new Map();
  await fetchVisits(addDays(todayLocal(), -120), todayLocal());
  if (!state.plan) {
    showOnly("view-setup");
    return;
  }
  // Open on the next workout day after the last logged one (or resume
  // today if sets are already logged today) — never just Day 1.
  state.dayKey = initialDayKey(state.plan.days, todayLocal(), state.recentDoneDays);
  renderTracker(true);
  showOnly("view-tracker");
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("login-email").value.trim();
  const btn = $("login-submit");
  btn.disabled = true;
  $("login-error").classList.add("hidden");
  try {
    const { status, data } = await api("/api/auth/request-link", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
    if (status === 429) {
      $("login-error").textContent = "Too many link requests for this email. Wait an hour and try again.";
      $("login-error").classList.remove("hidden");
    } else if (!data || !data.ok) {
      $("login-error").textContent = "Couldn't send the link. Check the email address and try again.";
      $("login-error").classList.remove("hidden");
    } else {
      $("login-form").classList.add("hidden");
      $("login-sent").classList.remove("hidden");
      if (data.devLink) {
        $("login-dev-link").classList.remove("hidden");
        $("login-dev-a").href = data.devLink;
      }
    }
  } catch {
    $("login-error").textContent = "Couldn't reach the server. Check your connection and try again.";
    $("login-error").classList.remove("hidden");
  } finally {
    btn.disabled = false;
  }
});
$("signout-btn").addEventListener("click", async () => {
  await api("/api/auth/logout", { method: "POST" });
  location.reload();
});

// ---------- setup / templates ----------
async function fetchTemplate(t) {
  const res = await fetch(t.file);
  if (!res.ok) throw new Error("template fetch failed");
  return res.json();
}
function renderTemplateList() {
  const list = $("template-list");
  list.innerHTML = "";
  for (const t of TEMPLATES) {
    const b = el("button", "template-btn");
    b.type = "button";
    const days = el("span", "t-days", t.days);
    const info = el("span");
    info.append(el("span", "t-name", t.name), el("div", "t-sub", t.sub));
    b.append(days, info);
    b.onclick = async () => {
      b.disabled = true;
      try {
        const plan = await fetchTemplate(t);
        const { status, data } = await api("/api/me/plan", {
          method: "POST",
          body: JSON.stringify({ plan, slot: t.id }),
        });
        if (status === 200 && data && data.ok) {
          state.dayKey = null;
          await loadPlanAndProgress();
          showToast(`${t.name} saved — welcome to FORGE!`);
        } else {
          showBanner("Couldn't save that plan. Please reload and try again.");
        }
      } catch {
        showBanner("Couldn't load that template. Check your connection and try again.");
      } finally {
        b.disabled = false;
      }
    };
    list.append(b);
  }
  renderSwitchSplit();
}
// ---------- split toggle (tracker) ----------
function paintSplitToggle() {
  document.querySelectorAll("#splittoggle button").forEach((b) => {
    b.classList.toggle("active", b.dataset.slot === state.slot);
    b.setAttribute("aria-pressed", b.dataset.slot === state.slot ? "true" : "false");
  });
}
async function switchSlot(slot) {
  if (slot === state.slot || !state.plan) return;
  const btns = document.querySelectorAll("#splittoggle button");
  btns.forEach((b) => { b.disabled = true; });
  try {
    const { status, data } = await api("/api/me/plan/active", {
      method: "POST",
      body: JSON.stringify({ slot }),
    });
    if (status !== 200 || !data || !data.ok) throw new Error("switch failed");
    let plan = data.plan;
    if (!plan) {
      // Untouched slot: seed it with its default template and save.
      const t = TEMPLATES.find((x) => x.id === slot);
      plan = await fetchTemplate(t);
      const save = await api("/api/me/plan", {
        method: "POST",
        body: JSON.stringify({ plan, slot }),
      });
      if (save.status !== 200 || !save.data || !save.data.ok) throw new Error("seed failed");
    }
    state.slot = slot;
    state.plan = plan;
    state.slots = data.slots || state.slots;
    state.dayKey = initialDayKey(plan.days, todayLocal(), state.recentDoneDays);
    state.progressCache = null;
    renderTracker(true);
    showToast(`Switched to ${plan.name}.`);
  } catch {
    showBanner("Couldn't switch splits. Check your connection and try again.");
    paintSplitToggle();
  } finally {
    btns.forEach((b) => { b.disabled = false; });
  }
}
$("splittoggle").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-slot]");
  if (b) switchSlot(b.dataset.slot);
});

// Editor "Your splits" cards: each split keeps its own saved plan. Tapping
// a card loads that split's saved plan into the editor (seeding the default
// template if untouched); saving makes it the active split. "Reset" loads
// the default starter into the editor instead, replacing on save.
function renderSwitchSplit() {
  const list = $("ed-template-list");
  if (!list) return;
  list.innerHTML = "";
  const editingSlot = state.editor ? state.editor.slot : state.slot;
  for (const t of TEMPLATES) {
    const saved = state.slots.find((x) => x.slot === t.id);
    const b = el("button", "template-btn" + (editingSlot === t.id ? " current" : ""));
    b.type = "button";
    const days = el("span", "t-days", t.days);
    const info = el("span");
    const sub = saved && saved.has_plan && saved.name !== t.name
      ? `${saved.name} · saved`
      : t.sub;
    info.append(el("span", "t-name", t.name), el("div", "t-sub", sub));
    b.append(days, info);
    if (editingSlot === t.id) b.append(el("span", "t-current", state.slot === t.id ? "Active" : "Editing"));
    const reset = el("span", "t-reset", "Reset");
    reset.setAttribute("role", "button");
    reset.setAttribute("aria-label", `Reset ${t.name} to the default starter`);
    reset.onclick = (e) => { e.stopPropagation(); resetSlotToDefault(t, b); };
    b.append(reset);
    b.onclick = () => loadSlotIntoEditor(t, b);
    list.append(b);
  }
}
async function loadSlotIntoEditor(t, btn) {
  if (state.editor && state.editor.slot === t.id) return;
  if (btn) btn.disabled = true;
  try {
    const { data } = await api(`/api/me/plan?slot=${t.id}`);
    let plan = data && data.ok ? data.plan : null;
    if (!plan) plan = await fetchTemplate(t); // untouched slot: default template
    state.editor = { draft: plan, dayKey: plan.days[0].key, slot: t.id };
    $("ed-errors").classList.add("hidden");
    renderEditor();
    showToast(`Editing your ${t.name}. Save to make it active.`);
    $("ed-form-section").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch {
    showBanner("Couldn't load that split. Check your connection and try again.");
  } finally {
    if (btn) btn.disabled = false;
  }
}
async function resetSlotToDefault(t, btn) {
  const ok = window.confirm(
    `Reset your ${t.name} to the default starter?\n\n` +
    `This loads the starter into the editor below. Nothing is saved until you preview and confirm, ` +
    `and your logged sets, visits, and streak are not touched.`);
  if (!ok) return;
  if (btn) btn.disabled = true;
  try {
    const plan = await fetchTemplate(t);
    state.editor = { draft: plan, dayKey: plan.days[0].key, slot: t.id };
    $("ed-errors").classList.add("hidden");
    renderEditor();
    showToast(`${t.name} starter loaded — review, then Save.`);
    $("ed-form-section").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch {
    showBanner("Couldn't load that template. Check your connection and try again.");
  } finally {
    if (btn) btn.disabled = false;
  }
}
$("build-own-btn").addEventListener("click", async () => {
  const starter = await fetchTemplate(TEMPLATES[0]);
  openEditor(starter, "5");
});

// ---------- tracker ----------
function activeDaysWithin(n) {
  const today = todayLocal();
  const from = addDays(today, -(n - 1));
  let count = 0;
  for (const [date, kinds] of state.visits) {
    if (kinds.size && date >= from && date <= today) count++;
  }
  return count;
}
function renderStatsChips(container) {
  container.innerHTML = "";
  const s = state.stats || {};
  const chips = [
    { n: s.streak ?? "–", k: "Day streak", hot: (s.streak || 0) > 0 },
    { n: `${activeDaysWithin(7)}<small>/7</small>`, k: "Active this week" },
    { n: s.total_visits ?? "–", k: "Gym visits" },
  ];
  for (const c of chips) {
    const d = el("div", "p-stat" + (c.hot ? " hot" : ""));
    const n = el("div", "n");
    n.innerHTML = c.n;
    d.append(n, el("div", "k", c.k));
    container.append(d);
  }
}

function renderTracker(openCurrentDay) {
  const plan = state.plan;
  paintSplitToggle();
  renderStatsChips($("tracker-stats"));
  const tabs = $("day-tabs");
  tabs.innerHTML = "";
  plan.days.forEach((day) => {
    const b = el("button", "daytab" + (day.key === state.dayKey ? " active" : ""));
    b.type = "button";
    b.setAttribute("role", "tab");
    b.append(el("small", null, day.title), document.createTextNode(day.label));
    b.onclick = () => openDay(day.key);
    tabs.append(b);
  });
  if (openCurrentDay) openDay(state.dayKey);
  else {
    const day = plan.days.find((d) => d.key === state.dayKey) || plan.days[0];
    renderDay(day);
  }
}

async function loadTodaySets(dayKey) {
  state.todaySets = new Map();
  try {
    const { data } = await api(`/api/me/sets?date=${todayLocal()}`);
    if (data && data.ok) {
      for (const s of data.sets) {
        if (s.day_key === dayKey) state.todaySets.set(`${s.exercise}|${s.set_no}`, s);
      }
    }
  } catch { /* sets stay empty; logging will retry on change */ }
}

async function openDay(dayKey) {
  const plan = state.plan;
  const day = plan.days.find((d) => d.key === dayKey) || plan.days[0];
  state.dayKey = day.key;
  document.querySelectorAll("#day-tabs .daytab").forEach((b, i) => {
    b.classList.toggle("active", plan.days[i].key === day.key);
  });
  await loadTodaySets(day.key);
  renderDay(day);
  // Hybrid tracking: opening a day auto-logs a gym visit for today.
  const today = todayLocal();
  const already = state.visits.get(today)?.has("gym");
  try {
    await api("/api/me/visits", { method: "POST", body: JSON.stringify({ date: today, kind: "gym" }) });
  } catch { /* visit will be retried next open; nothing is lost */ }
  if (!already) {
    mergeVisits([{ date: today, kind: "gym" }]);
    if (state.stats) {
      state.stats.total_visits += 1;
      if (!state.stats.streak) state.stats.streak = 1;
    }
    renderStatsChips($("tracker-stats"));
    showToast("Visit logged for today", "Undo", async () => {
      await api(`/api/me/visits?date=${today}&kind=gym`, { method: "DELETE" });
      state.visits.get(today)?.delete("gym");
      if (state.stats) state.stats.total_visits = Math.max(0, state.stats.total_visits - 1);
      renderStatsChips($("tracker-stats"));
    });
  }
}

function youtubeId(demoUrl) {
  try {
    const u = new URL(demoUrl);
    if (u.hostname.endsWith("youtube.com") && u.searchParams.get("v")) return u.searchParams.get("v");
    if (u.hostname === "youtu.be") return u.pathname.slice(1);
  } catch { return null; }
  return null;
}

// Demo drawer: YouTube thumbnail poster first, embed loads on tap.
function buildDemo(demoUrl, name) {
  const wrap = el("div", "demo-frame");
  const id = youtubeId(demoUrl);
  const media = el("div", "media");
  if (id) {
    const poster = el("button", "poster");
    poster.type = "button";
    poster.style.backgroundImage = `url('https://i.ytimg.com/vi/${id}/hqdefault.jpg')`;
    poster.setAttribute("aria-label", `Play ${name} demo`);
    poster.innerHTML = '<span class="play-btn"><svg viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z"/></svg></span>';
    poster.onclick = () => {
      const ifr = document.createElement("iframe");
      ifr.src = `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1&autoplay=1`;
      ifr.title = `${name} demo`;
      ifr.loading = "lazy";
      ifr.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
      ifr.allowFullscreen = true;
      media.innerHTML = "";
      media.append(ifr);
    };
    media.append(poster);
    wrap.append(media);
    const cap = el("div", "demo-cap");
    const a = el("a", null, "Won't play? Open ↗");
    a.href = `https://www.youtube.com/watch?v=${id}`;
    a.target = "_blank";
    a.rel = "noopener";
    cap.append(el("span", null, "Tap to play here"), a);
    wrap.append(cap);
  } else if (/\.(gif|mp4)$/i.test(demoUrl)) {
    if (/\.mp4$/i.test(demoUrl)) {
      const v = document.createElement("video");
      v.className = "frame";
      v.controls = true;
      v.playsInline = true;
      v.preload = "metadata";
      v.src = demoUrl;
      media.append(v);
    } else {
      const img = document.createElement("img");
      img.className = "frame";
      img.loading = "lazy";
      img.alt = `${name} demo`;
      img.src = demoUrl;
      media.append(img);
    }
    wrap.append(media);
  } else {
    const a = el("a", null, "Open demo ↗");
    a.href = demoUrl;
    a.target = "_blank";
    a.rel = "noopener";
    wrap.append(a);
  }
  return wrap;
}

function renderDay(day) {
  const wrap = $("day-content");
  wrap.innerHTML = "";
  const head = el("div", "day-head");
  head.append(el("div", "day-kicker", day.label));
  head.append(el("h2", "day-title", day.title));
  if (day.note) head.append(el("div", "day-note", day.note));
  const track = el("div", "track");
  const fill = document.createElement("i");
  fill.id = "day-track-fill";
  track.append(fill);
  head.append(track);
  const trackLabel = el("div", "track-label");
  trackLabel.id = "day-track-label";
  head.append(trackLabel);
  wrap.append(head);

  day.exercises.forEach((ex, idx) => {
    wrap.append(renderExerciseCard(day, ex, idx));
  });
  if (day.finisher) {
    const f = el("div", "finisher");
    f.append(el("b", null, "Finisher "), document.createTextNode(day.finisher));
    wrap.append(f);
  }
  updateDayProgress(day);
}

function savedSetsFor(ex) {
  const m = new Map();
  for (let i = 1; i <= ex.sets; i++) {
    const row = state.todaySets.get(`${ex.name}|${i}`);
    if (row) m.set(i, row);
  }
  return m;
}

function updateDayProgress(day) {
  const total = day.exercises.length;
  const done = day.exercises.filter((ex) => isExerciseDone(ex, savedSetsFor(ex))).length;
  const fill = $("day-track-fill");
  const label = $("day-track-label");
  if (!fill || !label) return;
  fill.style.width = total ? `${Math.round((done / total) * 100)}%` : "0";
  label.innerHTML = done
    ? `<b>${done} of ${total} exercises</b> done today — keep going.`
    : `${total} exercises planned. Tick each one off as you finish it.`;
}

// "How to" expand: numbered steps + Avoid callout, like FORGE-personal.
// Plan-provided steps/avoid win; the built-in library (howto.js) fills in
// for saved plans that predate the fields. Returns null when neither has
// anything for this exercise.
function buildHowto(ex) {
  const howto = howtoFor(ex);
  if (!howto) return null;
  const btn = el("button", "btn howto-btn", "How to");
  btn.type = "button";
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-label", `How to do ${ex.name}`);
  const drawer = el("div", "howto-drawer hidden");
  if (howto.steps) {
    const ol = el("ol", "howto-steps");
    for (const step of howto.steps) ol.append(el("li", null, step));
    drawer.append(ol);
  }
  if (howto.avoid) {
    const avoid = el("div", "avoid");
    avoid.append(el("b", null, "Avoid "), document.createTextNode(howto.avoid));
    drawer.append(avoid);
  }
  btn.onclick = () => {
    const opening = drawer.classList.contains("hidden");
    drawer.classList.toggle("hidden", !opening);
    btn.setAttribute("aria-expanded", opening ? "true" : "false");
    btn.textContent = opening ? "▽ Hide how to" : "How to";
  };
  return { btn, drawer };
}

function renderExerciseCard(day, ex, idx) {
  const card = el("div", "card ex");
  card.style.animationDelay = `${0.02 + idx * 0.04}s`;
  const head = el("div", "ex-head");
  head.append(el("div", "idx", String(idx + 1).padStart(2, "0")));
  const imgSrc = muscleImageFor(ex.target);
  if (imgSrc) {
    const diag = el("div", "diagram");
    const img = document.createElement("img");
    img.className = "muscle";
    img.src = imgSrc;
    img.alt = `${muscleGroupFor(ex.target)} muscles`;
    img.loading = "lazy";
    diag.append(img);
    head.append(diag);
  }
  const info = el("div", "ex-info");
  info.append(el("h3", "ex-name", ex.name));
  const metrics = el("div", "metrics");
  metrics.append(el("span", "pill sr", formatSetsReps(ex)));
  if (ex.rest_seconds > 0) {
    const rest = el("button", "pill rest", `⏱ rest ${formatRest(ex.rest_seconds)}`);
    rest.type = "button";
    rest.title = "Start rest timer";
    rest.onclick = () => startRestTimer(ex.rest_seconds, ex.name);
    metrics.append(rest);
  }
  info.append(metrics);
  if (ex.target) info.append(el("div", "ex-target", ex.target));
  if (ex.cue) info.append(el("div", "ex-cue", ex.cue));
  if (ex.beginner) info.append(el("div", "beg", beginnerHintForUnit(ex.beginner, unit())));
  const pr = state.stats && state.stats.prs && state.stats.prs[ex.name];
  if (pr) {
    info.append(el("div", "pr", `Best: ${fmtWeight(pr.weight)} ${unit()} × ${pr.reps ?? "–"} (${pr.date})`));
  }
  head.append(info);
  card.append(head);

  const howto = buildHowto(ex);
  if (ex.demo_url || ex.alt || howto) {
    const actions = el("div", "actions");
    const drawers = [];
    if (ex.demo_url || ex.alt) {
      const btn = el("button", "btn play", "▶ Demo");
      btn.type = "button";
      const drawer = el("div", "demo-drawer hidden");
      btn.onclick = () => {
        const opening = drawer.classList.contains("hidden");
        if (opening && !drawer.dataset.built) {
          if (ex.demo_url) drawer.append(buildDemo(ex.demo_url, ex.name));
          if (ex.alt) {
            drawer.append(el("div", "demo-label", ex.alt.label));
            drawer.append(buildDemo(ex.alt.demo_url, ex.alt.label));
          }
          drawer.dataset.built = "1";
        }
        drawer.classList.toggle("hidden", !opening);
        btn.textContent = opening ? "▽ Hide demo" : "▶ Demo";
      };
      actions.append(btn);
      drawers.push(drawer);
    }
    if (howto) {
      actions.append(howto.btn);
      drawers.push(howto.drawer);
    }
    card.append(actions, ...drawers);
  }

  card.append(renderExerciseTick(day, ex, card));
  refreshCardDone(day, ex, card);
  return card;
}

function refreshCardDone(day, ex, card) {
  const saved = savedSetsFor(ex);
  const ticked = isExerciseDone(ex, saved);
  card.classList.toggle("done", ticked);
  const tick = card.querySelector(".ex-tick");
  if (tick) {
    tick.classList.toggle("on", ticked);
    tick.setAttribute("aria-pressed", ticked ? "true" : "false");
    tick.setAttribute("aria-label", ticked ? `${ex.name} done — tap to undo` : `Mark ${ex.name} done`);
  }
  const setsBtn = card.querySelector(".sets-toggle");
  if (setsBtn) {
    const done = countDoneSets(ex, saved);
    const open = setsBtn.getAttribute("aria-expanded") === "true";
    setsBtn.textContent = `${done}/${ex.sets} sets ${open ? "▴" : "▾"}`;
  }
}

// Default footer, like the personal site: one weight box + one big tick for
// the whole exercise. Ticking writes every prescribed set row; the "sets"
// expand reveals per-set rows for detail editing.
function renderExerciseTick(day, ex, card) {
  const wrap = el("div", "ex-foot");
  const modeTag = { each: "/hand", bar: "total", stack: "stack", bw: "added" }[ex.mode] || "";
  const row = el("div", "ex-tick-row");

  const wLabel = el("label", "ex-w-label");
  wLabel.innerHTML = `${unit()}<em>${modeTag}</em>`;
  const w = document.createElement("input");
  w.type = "number";
  w.min = "0";
  w.step = "0.5";
  w.inputMode = "decimal";
  w.className = "ex-weight";
  w.placeholder = ex.mode === "bw" ? "added" : "weight";
  const prefill = prefillWeightLb(ex, savedSetsFor(ex));
  w.value = prefill != null ? fmtWeight(prefill) : "";
  w.setAttribute("aria-label", `${ex.name} weight in ${unit()}`);

  const tick = el("button", "ex-tick", "✓");
  tick.type = "button";

  const setsBtn = el("button", "sets-toggle");
  setsBtn.type = "button";
  setsBtn.setAttribute("aria-expanded", "false");
  setsBtn.setAttribute("aria-label", `Show per-set logging for ${ex.name}`);

  const setsBox = el("div", "sets-wrap hidden");
  setsBtn.onclick = () => {
    const opening = setsBox.classList.contains("hidden");
    if (opening && !setsBox.dataset.built) {
      setsBox.append(renderSetRows(day, ex, card));
      setsBox.dataset.built = "1";
    }
    setsBox.classList.toggle("hidden", !opening);
    setsBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    refreshCardDone(day, ex, card);
  };

  const weightLb = () => {
    const dispW = w.value === "" ? null : parseFloat(w.value);
    return dispW != null && Number.isFinite(dispW)
      ? Math.round(dispToLb(dispW) * 10) / 10
      : null;
  };
  const writeAll = async (done) => {
    const payloads = exerciseTickPayloads({
      date: todayLocal(), dayKey: day.key, exercise: ex, weightLb: weightLb(), done,
    });
    const results = await Promise.all(payloads.map((payload) =>
      api("/api/me/sets", { method: "POST", body: JSON.stringify(payload) })));
    let anyOk = false;
    results.forEach(({ ok }, i) => {
      if (ok) { state.todaySets.set(`${ex.name}|${payloads[i].set_no}`, payloads[i]); anyOk = true; }
    });
    if (anyOk) {
      state.progressCache = null;
      // Keep expanded per-set rows in sync with the tick write.
      if (setsBox.dataset.built) {
        setsBox.innerHTML = "";
        setsBox.append(renderSetRows(day, ex, card));
      }
      refreshCardDone(day, ex, card);
      updateDayProgress(day);
    }
    return anyOk;
  };

  tick.onclick = async () => {
    const done = !isExerciseDone(ex, savedSetsFor(ex));
    const ok = await writeAll(done);
    if (ok && done && ex.rest_seconds > 0) startRestTimer(ex.rest_seconds, ex.name);
  };
  // Editing the weight after ticking updates every set row to match.
  w.addEventListener("change", () => {
    if (isExerciseDone(ex, savedSetsFor(ex))) writeAll(true);
  });

  row.append(wLabel, w, setsBtn, tick);
  wrap.append(row, setsBox);
  return wrap;
}

function renderSetRows(day, ex, card) {
  const box = el("div", "sets");
  const timed = ex.duration_seconds != null;
  const modeTag = { each: "/hand", bar: "total", stack: "stack", bw: "added" }[ex.mode] || "";
  for (let i = 1; i <= ex.sets; i++) {
    const saved = state.todaySets.get(`${ex.name}|${i}`) || {};
    const row = el("div", "set-row" + (saved.done ? " done" : ""));
    row.append(el("span", "set-no", String(i)));
    const wLabel = el("label");
    wLabel.innerHTML = `${unit()}<em>${modeTag}</em>`;
    const w = document.createElement("input");
    w.type = "number";
    w.min = "0";
    w.step = "0.5";
    w.inputMode = "decimal";
    w.placeholder = ex.mode === "bw" ? "added" : "weight";
    w.value = saved.weight != null ? fmtWeight(saved.weight) : "";
    w.setAttribute("aria-label", `Set ${i} weight in ${unit()}`);
    const rLabel = el("label", null, timed ? "sec" : "reps");
    const r = document.createElement("input");
    r.type = "number";
    r.min = "0";
    r.step = "1";
    r.inputMode = "numeric";
    r.placeholder = timed ? String(ex.duration_seconds) : String(ex.reps_max ?? ex.reps_min ?? "");
    r.value = saved.reps ?? "";
    r.setAttribute("aria-label", `Set ${i} ${timed ? "seconds" : "reps"}`);
    const doneBtn = el("button", "done-check", "✓");
    doneBtn.type = "button";
    doneBtn.setAttribute("aria-label", `Set ${i} done`);
    doneBtn.setAttribute("aria-pressed", saved.done ? "true" : "false");
    let done = !!saved.done;
    const save = async () => {
      const dispW = w.value === "" ? null : parseFloat(w.value);
      const weightLb = dispW != null && Number.isFinite(dispW)
        ? Math.round(dispToLb(dispW) * 10) / 10
        : null;
      const reps = r.value === "" ? null : parseInt(r.value, 10);
      const payload = {
        date: todayLocal(),
        day_key: day.key,
        exercise: ex.name,
        set_no: i,
        weight: weightLb,
        reps: Number.isInteger(reps) ? reps : null,
        done: done ? 1 : 0,
      };
      row.classList.toggle("done", done);
      doneBtn.setAttribute("aria-pressed", done ? "true" : "false");
      const { ok } = await api("/api/me/sets", { method: "POST", body: JSON.stringify(payload) });
      if (ok) {
        state.todaySets.set(`${ex.name}|${i}`, payload);
        state.progressCache = null;
        refreshCardDone(day, ex, card);
        updateDayProgress(day);
      }
    };
    w.addEventListener("change", save);
    r.addEventListener("change", save);
    doneBtn.onclick = () => {
      done = !done;
      save();
      // Finishing a set starts the rest countdown, like the personal site.
      if (done && ex.rest_seconds > 0) startRestTimer(ex.rest_seconds, ex.name);
    };
    row.append(wLabel, w, rLabel, r, doneBtn);
    box.append(row);
  }
  return box;
}


// ---------- rest timer ----------
const rest = { total: 0, endsAt: 0, remainingMs: 0, paused: false, interval: null, label: "" };
function fmtClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.22, 0.44].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.2);
    });
  } catch { /* audio unavailable; vibration + visual still fire */ }
}
function paintRest() {
  const remaining = rest.paused ? rest.remainingMs : rest.endsAt - Date.now();
  $("rest-count").textContent = fmtClock(remaining);
  $("rest-label").textContent = rest.label;
  $("rest-pause").textContent = rest.paused ? "Resume" : "Pause";
  const pct = rest.total > 0 ? Math.max(0, Math.min(100, (remaining / (rest.total * 1000)) * 100)) : 0;
  $("rest-fill").style.width = `${pct}%`;
}
function stopRestInterval() {
  if (rest.interval) clearInterval(rest.interval);
  rest.interval = null;
}
function startRestTimer(seconds, label) {
  rest.total = seconds;
  rest.label = `Rest — ${label}`;
  rest.paused = false;
  rest.endsAt = Date.now() + seconds * 1000;
  $("restbar").classList.remove("hidden", "done");
  paintRest();
  stopRestInterval();
  rest.interval = setInterval(() => {
    paintRest();
    if (!rest.paused && rest.endsAt - Date.now() <= 0) {
      stopRestInterval();
      $("rest-count").textContent = "0:00";
      $("rest-label").textContent = "Done — next set!";
      $("rest-fill").style.width = "0%";
      $("restbar").classList.add("done");
      beep();
      if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
      setTimeout(() => $("restbar").classList.add("hidden"), 4000);
    }
  }, 200);
}
$("rest-pause").addEventListener("click", () => {
  if (rest.paused) {
    rest.endsAt = Date.now() + rest.remainingMs;
    rest.paused = false;
  } else {
    rest.remainingMs = Math.max(0, rest.endsAt - Date.now());
    rest.paused = true;
  }
  paintRest();
});
$("rest-plus").addEventListener("click", () => {
  rest.total += 15;
  if (rest.paused) rest.remainingMs += 15000;
  else rest.endsAt += 15000;
  $("restbar").classList.remove("done");
  paintRest();
});
$("rest-reset").addEventListener("click", () => startRestTimer(rest.total, rest.label.replace(/^Rest — /, "")));
$("rest-close").addEventListener("click", () => {
  stopRestInterval();
  $("restbar").classList.add("hidden");
});

// ---------- consistency calendar (on the Progress screen) ----------
$("cal-prev").addEventListener("click", async () => {
  state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() - 1, 1);
  await ensureMonthLoaded(state.calMonth);
  renderCalendar();
});
$("cal-next").addEventListener("click", async () => {
  const next = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() + 1, 1);
  const now = new Date();
  if (next > new Date(now.getFullYear(), now.getMonth(), 1)) return;
  state.calMonth = next;
  await ensureMonthLoaded(state.calMonth);
  renderCalendar();
});
async function ensureMonthLoaded(monthDate) {
  const from = todayLocal(new Date(monthDate.getFullYear(), monthDate.getMonth(), 1));
  const to = todayLocal(new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0));
  await fetchVisits(from, to);
}

function renderCalendar() {
  const month = state.calMonth;
  const y = month.getFullYear();
  const m = month.getMonth();
  const today = todayLocal();
  const now = new Date();
  $("cal-title").innerHTML = `${MONTHS[m]}<small>${y}</small>`;
  $("cal-next").disabled = y === now.getFullYear() && m === now.getMonth();

  const grid = $("cal-grid");
  grid.innerHTML = "";
  // Monday-first grid covering the whole month (leading/trailing days shown muted).
  const first = new Date(y, m, 1);
  const lead = (first.getDay() + 6) % 7;
  const start = new Date(y, m, 1 - lead);
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const ds = todayLocal(d);
    const kinds = state.visits.get(ds) || new Set();
    const gym = kinds.has("gym");
    const act = kinds.has("activity");
    const cell = el("button", "cal-day");
    cell.type = "button";
    if (d.getMonth() !== m) cell.classList.add("other-month");
    if (ds > today) cell.classList.add("future");
    if (gym && act) cell.classList.add("both");
    else if (gym) cell.classList.add("gym");
    else if (act) cell.classList.add("act");
    if (ds === today) cell.classList.add("today");
    if (ds === state.calSelected) cell.classList.add("selected");
    cell.append(el("span", "dnum", String(d.getDate())));
    const tag = ds === today ? "Today" : gym && act ? "Both" : gym ? "Gym" : act ? "Active" : "";
    cell.append(el("span", "dtag", tag));
    cell.setAttribute("aria-label",
      `${prettyDate(ds)}${ds === today ? " (today)" : ""}: ${gym && act ? "gym and activity day" : gym ? "gym day" : act ? "activity day" : "rest day"}`);
    if (ds <= today) cell.onclick = () => cycleDay(ds);
    else cell.disabled = true;
    grid.append(cell);
    // Stop after the week that contains the last day of the month.
    if (i >= 34 && d.getMonth() !== m && d.getDay() === 0) break;
  }
  paintCalDetail();
}

function paintCalDetail() {
  const ds = state.calSelected;
  const detail = $("cal-detail");
  if (!ds) { detail.textContent = ""; return; }
  const kinds = state.visits.get(ds) || new Set();
  const what = kinds.has("gym") && kinds.has("activity")
    ? "gym + activity day"
    : kinds.has("gym") ? "gym day"
    : kinds.has("activity") ? "activity day"
    : "rest day";
  detail.innerHTML = `<b>${prettyDate(ds)}${ds === todayLocal() ? " (today)" : ""}</b> — ${what}. Tap to change.`;
}

// Tap cycles: rest -> gym -> activity -> rest. A both-day clears to rest.
async function cycleDay(ds) {
  state.calSelected = ds;
  const kinds = state.visits.get(ds) || new Set();
  const gym = kinds.has("gym");
  const act = kinds.has("activity");
  const ops = [];
  if (!gym && !act) ops.push(["POST", "gym"]);
  else if (gym && !act) ops.push(["DELETE", "gym"], ["POST", "activity"]);
  else if (!gym && act) ops.push(["DELETE", "activity"]);
  else ops.push(["DELETE", "gym"], ["DELETE", "activity"]);
  // Optimistic update, then persist.
  const next = new Set(kinds);
  for (const [method, kind] of ops) {
    if (method === "POST") next.add(kind); else next.delete(kind);
  }
  state.visits.set(ds, next);
  renderCalendar();
  renderProgressSummary();
  for (const [method, kind] of ops) {
    if (method === "POST") {
      await api("/api/me/visits", { method, body: JSON.stringify({ date: ds, kind }) });
    } else {
      await api(`/api/me/visits?date=${ds}&kind=${kind}`, { method });
    }
  }
  const { data } = await api("/api/me/stats");
  if (data && data.ok) state.stats = data;
  renderCalendar();
  renderProgressSummary();
}

// ---------- progress ----------
// Floating ball: tap toggles tracker <-> Progress; drag moves it out of
// the way while scrolling (position persists). A drag past the threshold
// never triggers the tap.
function openProgress() {
  const now = new Date();
  state.calMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  state.calSelected = todayLocal();
  showOnly("view-progress");
  renderCalendar();
  renderProgressSummary();
  renderProgress();
}
function backToWorkout() {
  showOnly("view-tracker");
  renderTracker(false);
}
$("progress-back").addEventListener("click", backToWorkout);

const BALL_POS_KEY = "forge_ball_pos";
const BALL_DRAG_THRESHOLD = 8; // px of movement before a press becomes a drag
function clampBallPos(x, y, size) {
  const maxX = Math.max(0, window.innerWidth - size);
  const maxY = Math.max(0, window.innerHeight - size);
  return {
    x: Math.min(Math.max(0, x), maxX),
    y: Math.min(Math.max(0, y), maxY),
  };
}
function placeBall(x, y) {
  const ball = $("progress-ball");
  const pos = clampBallPos(x, y, ball.offsetWidth || 64);
  ball.style.left = `${pos.x}px`;
  ball.style.top = `${pos.y}px`;
  ball.style.right = "auto";
  ball.style.bottom = "auto";
  return pos;
}
function restoreBallPos() {
  try {
    const raw = localStorage.getItem(BALL_POS_KEY);
    if (!raw) return;
    const { x, y } = JSON.parse(raw);
    if (Number.isFinite(x) && Number.isFinite(y)) placeBall(x, y);
  } catch { /* private mode / bad JSON: default corner position */ }
}
function initBall() {
  const ball = $("progress-ball");
  restoreBallPos();
  window.addEventListener("resize", () => {
    if (ball.style.left) placeBall(parseFloat(ball.style.left), parseFloat(ball.style.top));
  });
  let drag = null;
  let suppressClick = false;
  ball.addEventListener("pointerdown", (e) => {
    const rect = ball.getBoundingClientRect();
    drag = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      moved: false,
    };
    ball.setPointerCapture(e.pointerId);
  });
  ball.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved &&
        Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < BALL_DRAG_THRESHOLD) {
      return;
    }
    drag.moved = true;
    ball.classList.add("dragging");
    placeBall(e.clientX - drag.offsetX, e.clientY - drag.offsetY);
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.moved) {
      suppressClick = true;
      ball.classList.remove("dragging");
      try {
        localStorage.setItem(BALL_POS_KEY, JSON.stringify({
          x: parseFloat(ball.style.left),
          y: parseFloat(ball.style.top),
        }));
      } catch { /* private mode */ }
    }
    drag = null;
  };
  ball.addEventListener("pointerup", endDrag);
  ball.addEventListener("pointercancel", endDrag);
  ball.addEventListener("click", () => {
    if (suppressClick) { suppressClick = false; return; }
    if ($("view-progress").classList.contains("hidden")) openProgress();
    else backToWorkout();
  });
}
initBall();

function sparkline(vals, height = 34) {
  const w = 160, h = height, pad = 3;
  const min = Math.min(...vals), max = Math.max(...vals), rng = (max - min) || 1;
  const pts = vals.map((v, i) => {
    const x = pad + (vals.length === 1 ? (w - 2 * pad) : (i / (vals.length - 1)) * (w - 2 * pad));
    const y = h - pad - ((v - min) / rng) * (h - 2 * pad);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const last = pts[pts.length - 1].split(",");
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">` +
    `<polyline points="${pts.join(" ")}" fill="none" stroke="#ff5a2c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="${last[0]}" cy="${last[1]}" r="2.8" fill="#ffb347"/></svg>`;
}

async function loadProgressData() {
  if (state.progressCache) return state.progressCache;
  const names = [...new Set(state.plan.days.flatMap((d) => d.exercises.map((e) => e.name)))];
  const [bodyRes, ...setResults] = await Promise.all([
    api("/api/me/body-weight"),
    ...names.map((n) => api(`/api/me/sets?exercise=${encodeURIComponent(n)}`)),
  ]);
  const lifts = new Map();
  names.forEach((n, i) => {
    const rows = setResults[i].data && setResults[i].data.ok ? setResults[i].data.sets : [];
    if (rows.length) lifts.set(n, rows);
  });
  const body = bodyRes.data && bodyRes.data.ok ? bodyRes.data.entries : [];
  state.progressCache = { lifts, body };
  return state.progressCache;
}

// Max logged weight per date, oldest -> newest.
function liftSeries(rows) {
  const byDate = new Map();
  for (const r of rows) {
    if (r.weight == null) continue;
    byDate.set(r.date, Math.max(byDate.get(r.date) ?? 0, r.weight));
  }
  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, weight]) => ({ date, weight }));
}

// Streak chips + weekly chart paint from local state, so they update the
// instant a calendar day is tapped (no refetch, no flicker).
function renderProgressSummary() {
  const s = state.stats || {};
  $("progress-chips").innerHTML = `
    <div class="p-stat${(s.streak || 0) > 0 ? " hot" : ""}"><div class="n">${s.streak ?? "–"}</div><div class="k">Day streak</div></div>
    <div class="p-stat"><div class="n">${activeDaysWithin(7)}<small>/7</small></div><div class="k">Active · 7 days</div></div>
    <div class="p-stat"><div class="n">${activeDaysWithin(28)}<small>/28</small></div><div class="k">Active · 28 days</div></div>
    <div class="p-stat"><div class="n">${s.total_visits ?? "–"}</div><div class="k">Gym visits</div></div>`;
  $("weekly-chart").innerHTML = weeklyChartHTML();
}

// Last 12 weeks as stacked bars: gym (green) under activity (blue), total
// on top, week-start label below, current week ringed and labelled "now".
// Scale is honest: a full-height bar is at least 7 sessions.
function weeklyChartHTML() {
  const weeks = weeklySessions(state.visits, todayLocal(), 12);
  const maxTotal = Math.max(7, ...weeks.map((w) => w.gym + w.activity));
  const W = 360, H = 150, base = 120, top = 18;
  const slot = W / weeks.length;
  const bw = 17;
  let bars = "";
  weeks.forEach((w, i) => {
    const x = i * slot + (slot - bw) / 2;
    const cx = x + bw / 2;
    const total = w.gym + w.activity;
    const gymH = (w.gym / maxTotal) * (base - top);
    const actH = (w.activity / maxTotal) * (base - top);
    const current = i === weeks.length - 1;
    const label = current ? "now" : `${+w.start.slice(5, 7)}/${+w.start.slice(8, 10)}`;
    bars += `<g><title>Week of ${w.start}: ${w.gym} gym, ${w.activity} activity</title>`;
    if (current) {
      bars += `<rect class="wk-now-box" x="${i * slot + 2}" y="${top - 10}" width="${slot - 4}" height="${base - top + 10}" rx="6"/>`;
    }
    if (!total) {
      bars += `<rect class="wk-zero" x="${x}" y="${base - 2}" width="${bw}" height="2" rx="1"/>`;
    }
    if (w.gym) {
      bars += `<rect class="wk-gym" x="${x}" y="${(base - gymH).toFixed(1)}" width="${bw}" height="${gymH.toFixed(1)}" rx="2.5"/>`;
    }
    if (w.activity) {
      bars += `<rect class="wk-act" x="${x}" y="${(base - gymH - actH).toFixed(1)}" width="${bw}" height="${actH.toFixed(1)}" rx="2.5"/>`;
    }
    if (total) {
      bars += `<text class="wk-val" x="${cx}" y="${(base - gymH - actH - 5).toFixed(1)}">${total}</text>`;
    }
    bars += `<text class="wk-lab${current ? " now" : ""}" x="${cx}" y="${base + 17}">${label}</text></g>`;
  });
  return `<svg class="wk-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Sessions per week for the last 12 weeks, gym and activity stacked">` +
    `<line class="wk-base" x1="0" y1="${base}" x2="${W}" y2="${base}"/>${bars}</svg>` +
    `<div class="cal-legend wk-legend"><span><i class="lg gym"></i> Gym</span>` +
    `<span><i class="lg act"></i> Activity</span>` +
    `<span class="wk-note">stacked sessions · weeks start Monday</span></div>`;
}

async function renderProgress() {
  const body = $("progress-body");
  body.innerHTML = '<p class="small">Loading your progress…</p>';
  const { lifts, body: bodyEntries } = await loadProgressData();
  const u = unit();
  let html = "";

  // Lifts
  html += `<div class="p-h">Lifts</div>`;
  const liftRows = [...lifts.entries()]
    .map(([name, rows]) => ({ name, series: liftSeries(rows), rows }))
    .filter((x) => x.series.length)
    .sort((a, b) => b.series.length - a.series.length);
  if (!liftRows.length) {
    html += `<div class="tele-msg">No weights logged yet. Log a set with a weight on any exercise and it'll chart here.</div>`;
  } else {
    for (const { name, series } of liftRows) {
      const vals = series.map((p) => lbToDisp(p.weight));
      const last = series[series.length - 1];
      const best = Math.max(...series.map((p) => p.weight));
      const pr = series.length > 1 && last.weight >= best ? '<span class="pr-badge">Best</span>' : "";
      html += `<div class="stat-ex"><div class="stat-name">${name.replace(/&/g, "&amp;").replace(/</g, "&lt;")}${pr}</div>` +
        `<div class="stat-row">${sparkline(vals)}` +
        `<div class="stat-meta">last <b>${fmtWeight(last.weight)}</b>${u} · best ${fmtWeight(best)}${u} · ${series.length}×</div></div></div>`;
    }
  }

  // Body weight
  html += `<div class="p-h">Body weight</div>
    <form class="body-form" id="body-form">
      <div class="fld"><label for="bw-in">Weight (${u})</label><input id="bw-in" type="number" step="0.1" min="0" inputmode="decimal" placeholder="—"></div>
      <div class="fld"><label for="body-date">Date</label><input id="body-date" type="date" value="${todayLocal()}" max="${todayLocal()}"></div>
      <button class="btn" type="submit" id="body-log">Log</button>
    </form>`;
  if (bodyEntries.length) {
    const vals = bodyEntries.map((e) => lbToDisp(e.weight_lb));
    const first = vals[0], last = vals[vals.length - 1];
    const delta = Math.round((last - first) * 10) / 10;
    const deltaHtml = bodyEntries.length > 1
      ? ` <span class="delta ${delta <= 0 ? "down" : "up"}">${delta > 0 ? "+" : ""}${delta}${u}</span>` : "";
    html += `<div class="body-trend">${sparkline(vals, 44)}<div class="lab">Weight <b>${Math.round(last * 10) / 10}${u}</b>${deltaHtml}</div></div>`;
    html += `<div class="body-list">` + [...bodyEntries].slice(-5).reverse().map((e) =>
      `<div class="row"><span>${e.date}</span><b>${fmtWeight(e.weight_lb)} ${u}</b>` +
      `<button type="button" data-bw-del="${e.date}">Delete</button></div>`).join("") + `</div>`;
  } else {
    html += `<p class="small" style="margin-top:10px">No body-weight entries yet. Log one a few times a week and the trend shows here.</p>`;
  }

  html += `<div style="margin-top:18px"><button class="btn primary" type="button" id="coach-copy">📋 Copy for coach</button></div>
    <div id="coach-fallback"></div>`;
  body.innerHTML = html;

  $("body-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("bw-in");
    const date = $("body-date").value;
    const v = parseFloat(input.value);
    if (!date || !Number.isFinite(v) || v <= 0) {
      showToast("Enter a weight first.");
      return;
    }
    const weightLb = Math.round(dispToLb(v) * 10) / 10;
    const { ok } = await api("/api/me/body-weight", {
      method: "POST",
      body: JSON.stringify({ date, weight_lb: weightLb }),
    });
    if (ok) {
      state.progressCache = null;
      showToast("Body weight logged.");
      renderProgress();
    } else {
      showToast("Couldn't save that entry.");
    }
  });
  body.querySelectorAll("[data-bw-del]").forEach((b) => {
    b.onclick = async () => {
      await api(`/api/me/body-weight?date=${b.dataset.bwDel}`, { method: "DELETE" });
      state.progressCache = null;
      renderProgress();
    };
  });
  $("coach-copy").onclick = () => copyForCoach($("coach-copy"), $("coach-fallback"));
}

// ---------- copy for coach ----------
async function coachText() {
  const { lifts, body: bodyEntries } = await loadProgressData();
  const u = unit();
  const s = state.stats || {};
  const lines = [];
  lines.push(`Workout summary — ${todayLocal()}`);
  lines.push(`Plan: ${state.plan ? state.plan.name : "none"} (${state.plan ? state.plan.days.map((d) => `${d.label}: ${d.title}`).join("; ") : ""})`);
  lines.push(`Streak: ${s.streak ?? 0} days · Active last 7 days: ${activeDaysWithin(7)} · last 28 days: ${activeDaysWithin(28)} · Total gym visits: ${s.total_visits ?? 0} · Activity days: ${s.total_activity_days ?? 0}`);
  const recent = [...state.visits.entries()]
    .filter(([date]) => date >= addDays(todayLocal(), -27))
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, kinds]) => `${date} (${[...kinds].join("+")})`);
  if (recent.length) lines.push(`\nRecent active days (last 28):\n${recent.join(", ")}`);
  const liftLines = [...lifts.entries()]
    .map(([name, rows]) => ({ name, series: liftSeries(rows) }))
    .filter((x) => x.series.length)
    .map(({ name, series }) =>
      `- ${name}: ${series.map((p) => fmtWeight(p.weight)).join(" → ")} ${u} (best ${fmtWeight(Math.max(...series.map((p) => p.weight)))} ${u})`);
  if (liftLines.length) {
    lines.push(`\nTop set weight per session, oldest → newest (${u}). Convention: dumbbells = per-hand, barbells = total bar+plates, machines = stack value:\n${liftLines.join("\n")}`);
  }
  if (bodyEntries.length) {
    lines.push(`\nBody weight (${u}, oldest → newest): ${bodyEntries.map((e) => fmtWeight(e.weight_lb)).join(" → ")}`);
  }
  lines.push(`\nTell me which lifts are progressing, which are stalled, and exactly what to change next session. Be specific.`);
  return lines.join("\n");
}
async function copyForCoach(btn, fallbackEl) {
  const original = btn ? btn.textContent : "";
  try {
    const txt = await coachText();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(txt);
      if (btn) btn.textContent = "✓ Copied — paste into an AI";
      showToast("Copied for coach.");
      setTimeout(() => { if (btn) btn.textContent = original; }, 3000);
    } else {
      throw new Error("no clipboard");
    }
  } catch {
    const txt = await coachText().catch(() => "");
    if (fallbackEl) {
      fallbackEl.innerHTML = '<div class="tele-msg" style="margin-top:12px">Select all &amp; copy, then paste into any AI:<textarea rows="10" readonly></textarea></div>';
      const ta = fallbackEl.querySelector("textarea");
      ta.value = txt;
      ta.focus();
      ta.select();
    } else {
      showToast("Couldn't copy — open Progress and use Copy for coach there.");
    }
  }
}

// ---------- admin (owner only) ----------
// Same SPA, swapped view: header Admin <-> "← My training" back to the
// tracker. The button only renders for is_admin, and /api/admin/stats
// re-checks the allowlist server-side, so this is presentation, not security.
$("admin-btn").addEventListener("click", () => {
  showOnly("view-admin");
  renderAdmin();
});
$("admin-back").addEventListener("click", () => {
  showOnly("view-tracker");
  renderTracker(false);
});

function escHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function shortDay(dateStr) {
  const d = new Date(dateStr + "T12:00:00");
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`;
}

// 14-day bar chart, today in ember. `series` entries carry the value under
// `field`; labels show first day, middle day, and "today".
function adminBarsHTML(series, field, ariaLabel) {
  const max = Math.max(1, ...series.map((d) => d[field]));
  const W = 360, H = 132, base = 104, top = 16;
  const slot = W / series.length;
  const bw = 15;
  let bars = "";
  series.forEach((d, i) => {
    const x = i * slot + (slot - bw) / 2;
    const cx = x + bw / 2;
    const v = d[field];
    const h = (v / max) * (base - top);
    const today = i === series.length - 1;
    bars += `<g><title>${d.date}: ${v}</title>`;
    if (v) {
      bars += `<rect class="${today ? "adm-bar-today" : "adm-bar"}" x="${x.toFixed(1)}" y="${(base - h).toFixed(1)}" width="${bw}" height="${h.toFixed(1)}" rx="2.5"/>`;
      bars += `<text class="wk-val" x="${cx.toFixed(1)}" y="${(base - h - 5).toFixed(1)}">${v}</text>`;
    } else {
      bars += `<rect class="wk-zero" x="${x.toFixed(1)}" y="${base - 2}" width="${bw}" height="2" rx="1"/>`;
    }
    if (i === 0 || i === 6 || today) {
      bars += `<text class="wk-lab${today ? " now" : ""}" x="${cx.toFixed(1)}" y="${base + 17}">${today ? "today" : shortDay(d.date)}</text>`;
    }
    bars += `</g>`;
  });
  return `<svg class="wk-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${ariaLabel}">` +
    `<line class="wk-base" x1="0" y1="${base}" x2="${W}" y2="${base}"/>${bars}</svg>`;
}

// 14-day activity: stacked gym (green) + activity (blue) bars, with unique
// active users as an ember dot line on the same scale.
function adminActivityHTML(series) {
  const max = Math.max(1, ...series.map((d) => Math.max(d.gym + d.activity, d.users)));
  const W = 360, H = 132, base = 104, top = 16;
  const slot = W / series.length;
  const bw = 15;
  let bars = "";
  const pts = [];
  series.forEach((d, i) => {
    const x = i * slot + (slot - bw) / 2;
    const cx = x + bw / 2;
    const gymH = (d.gym / max) * (base - top);
    const actH = (d.activity / max) * (base - top);
    const today = i === series.length - 1;
    bars += `<g><title>${d.date}: ${d.gym} gym, ${d.activity} activity, ${d.users} unique users</title>`;
    if (!d.gym && !d.activity) {
      bars += `<rect class="wk-zero" x="${x.toFixed(1)}" y="${base - 2}" width="${bw}" height="2" rx="1"/>`;
    }
    if (d.gym) bars += `<rect class="wk-gym" x="${x.toFixed(1)}" y="${(base - gymH).toFixed(1)}" width="${bw}" height="${gymH.toFixed(1)}" rx="2.5"/>`;
    if (d.activity) bars += `<rect class="wk-act" x="${x.toFixed(1)}" y="${(base - gymH - actH).toFixed(1)}" width="${bw}" height="${actH.toFixed(1)}" rx="2.5"/>`;
    if (i === 0 || i === 6 || today) {
      bars += `<text class="wk-lab${today ? " now" : ""}" x="${cx.toFixed(1)}" y="${base + 17}">${today ? "today" : shortDay(d.date)}</text>`;
    }
    bars += `</g>`;
    pts.push([cx, base - (d.users / max) * (base - top)]);
  });
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const dots = pts.map(([x, y]) => `<circle class="adm-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6"/>`).join("");
  return `<svg class="wk-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily gym and activity visits for the last 14 days, with unique active users">` +
    `<line class="wk-base" x1="0" y1="${base}" x2="${W}" y2="${base}"/>${bars}` +
    `<polyline class="adm-line" points="${line}"/>${dots}</svg>` +
    `<div class="cal-legend wk-legend"><span><i class="lg gym"></i> Gym visits</span>` +
    `<span><i class="lg act"></i> Activity visits</span>` +
    `<span><i class="lg adm-lg-users"></i> Unique users</span></div>`;
}

function adminHBarHTML(label, n, pct, sub) {
  return `<div class="adm-hbar"><div class="adm-hbar-top"><span>${escHtml(label)}</span>` +
    `<b>${n}${sub ? ` <small>${escHtml(sub)}</small>` : ""}</b></div>` +
    `<div class="adm-track"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div></div>`;
}

async function renderAdmin() {
  const body = $("admin-body");
  body.innerHTML = '<p class="small">Loading stats…</p>';
  const { status, data } = await api("/api/admin/stats");
  if (!data || !data.ok) {
    body.innerHTML = `<div class="tele-msg">${status === 403
      ? "This account isn't on the admin allowlist."
      : "Couldn't load admin stats. Check your connection and tap Admin again."}</div>`;
    return;
  }
  const t = data.totals;
  const card = (n, k, sub = "") =>
    `<div class="adm-card"><div class="adm-n">${n}</div><div class="adm-k">${k}</div>` +
    (sub ? `<div class="adm-sub">${sub}</div>` : "") + `</div>`;
  let html = `<div class="adm-grid">` +
    card(t.users, "Total users", `+${data.new_users.today} today · +${data.new_users.last7} last 7d`) +
    card(data.active.dau, "DAU", "unique active today") +
    card(data.active.wau, "WAU", "unique active · 7 days") +
    card(data.active.mau, "MAU", "unique active · 28 days") +
    card(t.visits, "Visits logged") +
    card(t.sets, "Sets recorded") +
    card(t.active_sessions, "Active sessions") +
    card(t.plans, "Plans saved") +
    `</div>`;

  html += `<div class="p-h">Signups · last 14 days</div><div class="card adm-panel">` +
    adminBarsHTML(data.signups_14d, "n", "Signups per day for the last 14 days") + `</div>`;

  html += `<div class="p-h">Activity · last 14 days</div><div class="card adm-panel">` +
    adminActivityHTML(data.activity_14d) + `</div>`;

  html += `<div class="p-h">Activation funnel</div><div class="card adm-panel">` +
    data.funnel.map((s) => adminHBarHTML(s.label, s.n, s.pct, `${s.pct}%`)).join("") + `</div>`;

  const maxSplit = Math.max(1, ...data.plan_split.map((p) => p.n));
  html += `<div class="p-h">Plan split</div><div class="card adm-panel">` +
    (data.plan_split.length
      ? data.plan_split.map((p) => adminHBarHTML(p.name, p.n, (p.n / maxSplit) * 100)).join("")
      : `<p class="small">No plans saved yet.</p>`) + `</div>`;

  html += `<div class="p-h">Recent users</div><div class="card adm-panel">` +
    (data.recent_users.length
      ? data.recent_users.map((u) =>
          `<div class="adm-user"><div class="adm-user-main"><div class="adm-user-email">${escHtml(u.email)}</div>` +
          `<div class="adm-user-sub">${escHtml(u.plan_name || "No plan yet")}</div></div>` +
          `<div class="adm-user-meta">joined ${shortDay(u.joined.slice(0, 10))}<br>` +
          `${u.last_active ? `active ${shortDay(u.last_active)}` : "not active yet"}</div></div>`).join("")
      : `<p class="small">No users yet.</p>`) + `</div>`;

  html += `<div id="admin-feedback"><div class="p-h">Feedback queue</div><div class="card adm-panel"><p class="small">Loading feedback…</p></div></div>`;
  body.innerHTML = html;
  renderAdminFeedback($("admin-feedback"));
}

// ---------- feedback / feature-request queue ----------
// Signed-in users submit from Settings (gear); the server knows their
// email from the session. The owner triages in the Admin screen below.
function openFeedback() {
  $("feedback-form-card").classList.remove("hidden");
  $("feedback-done-card").classList.add("hidden");
  $("feedback-error").classList.add("hidden");
  showOnly("view-feedback");
}
function feedbackError(msg) {
  const e = $("feedback-error");
  e.textContent = msg;
  e.classList.remove("hidden");
}
$("feedback-back").addEventListener("click", () => { showOnly("view-tracker"); renderTracker(false); });
$("feedback-done-back").addEventListener("click", () => { showOnly("view-tracker"); renderTracker(false); });
$("feedback-again").addEventListener("click", () => {
  $("feedback-message").value = "";
  $("feedback-count").textContent = "0";
  openFeedback();
});
$("feedback-message").addEventListener("input", (e) => {
  $("feedback-count").textContent = String(e.target.value.length);
});
$("feedback-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const message = $("feedback-message").value.trim();
  if (message.length < 10) {
    feedbackError("Give us a little more detail — at least 10 characters.");
    return;
  }
  const btn = $("feedback-submit");
  btn.disabled = true;
  btn.textContent = "Sending…";
  try {
    const { status, data } = await api("/api/me/feedback", {
      method: "POST",
      body: JSON.stringify({ category: $("feedback-category").value, message }),
    });
    if (data && data.ok) {
      $("feedback-form-card").classList.add("hidden");
      $("feedback-done-card").classList.remove("hidden");
      $("feedback-message").value = "";
      $("feedback-count").textContent = "0";
    } else if (status === 429) {
      feedbackError("You've sent a lot of feedback today — thank you! Try again tomorrow.");
    } else if (status === 503) {
      feedbackError("Feedback is being set up — please try again shortly.");
    } else if (data && data.error === "message_too_long") {
      feedbackError("That's a bit long — keep it under 1000 characters.");
    } else {
      feedbackError("Couldn't send that. Check your connection and try again.");
    }
  } catch {
    feedbackError("Couldn't reach the server. Try again.");
  } finally {
    btn.disabled = false;
    btn.textContent = "Send feedback";
  }
});

// Admin feedback queue: newest first, status actions per item. All user
// text is escaped — messages and emails are untrusted input.
const FEEDBACK_CATEGORY_LABEL = { feature: "💡 Feature", bug: "🐛 Bug", other: "💬 Other" };
async function renderAdminFeedback(container) {
  const { data } = await api("/api/admin/feedback");
  if (!data || !data.ok) {
    container.innerHTML = `<div class="p-h">Feedback queue</div><div class="card adm-panel"><p class="small">Couldn't load feedback.</p></div>`;
    return;
  }
  let html = `<div class="p-h">Feedback queue${data.new_count ? ` · ${data.new_count} new` : ""}</div><div class="card adm-panel">`;
  if (!data.available) {
    html += `<p class="small">Feedback table not migrated yet — apply docs/migration-2026-12-12-feedback.sql.</p>`;
  } else if (!data.feedback.length) {
    html += `<p class="small">No feedback yet. Share the app and it'll land here.</p>`;
  } else {
    html += data.feedback.map((f) => {
      const actions = f.status === "new"
        ? `<button class="btn small" type="button" data-fb-status="done" data-fb-id="${escHtml(f.id)}">Done</button>` +
          `<button class="btn small ghost" type="button" data-fb-status="dismissed" data-fb-id="${escHtml(f.id)}">Dismiss</button>`
        : `<button class="btn small ghost" type="button" data-fb-status="new" data-fb-id="${escHtml(f.id)}">Reopen</button>`;
      return `<div class="fb-item fb-${escHtml(f.status)}">
        <div class="fb-top">
          <span class="fb-cat">${escHtml(FEEDBACK_CATEGORY_LABEL[f.category] || f.category)}</span>
          <span class="fb-status">${escHtml(f.status)}</span>
          <span class="fb-meta">${escHtml(f.email)} · ${shortDay(f.created_at.slice(0, 10))}</span>
        </div>
        <p class="fb-msg">${escHtml(f.message)}</p>
        <div class="fb-actions">${actions}</div>
      </div>`;
    }).join("");
  }
  html += `</div>`;
  container.innerHTML = html;
  container.querySelectorAll("button[data-fb-status]").forEach((b) => {
    b.addEventListener("click", async () => {
      b.disabled = true;
      const { data: res } = await api(`/api/admin/feedback/${encodeURIComponent(b.dataset.fbId)}/status`, {
        method: "POST",
        body: JSON.stringify({ status: b.dataset.fbStatus }),
      });
      if (res && res.ok) renderAdminFeedback(container);
      else { b.disabled = false; showToast("Couldn't update that item."); }
    });
  });
}

// ---------- plan editor ----------
function blankExercise() {
  return {
    name: "", sets: 3, reps_min: 10, reps_max: 10, duration_seconds: null,
    rest_seconds: 60, mode: "each", demo_url: null, target: "", cue: "",
    beginner: null, steps: null, avoid: null, alt: null,
  };
}
function openEditor(plan, slot = state.slot) {
  const draft = JSON.parse(JSON.stringify(plan));
  state.editor = { draft, dayKey: draft.days[0].key, slot };
  ensureSuggestionsList();
  $("import-text").value = "";
  $("import-prompt-fallback").innerHTML = "";
  $("import-error").classList.add("hidden");
  $("ed-errors").classList.add("hidden");
  showOnly("view-editor");
  renderEditor();
}
function ensureSuggestionsList() {
  if ($("ex-suggestions")) return;
  const dl = document.createElement("datalist");
  dl.id = "ex-suggestions";
  for (const s of EXERCISE_SUGGESTIONS) {
    const o = document.createElement("option");
    o.value = s;
    dl.append(o);
  }
  $("view-editor").append(dl);
}
function editorDay() {
  const { draft, dayKey } = state.editor;
  return draft.days.find((d) => d.key === dayKey) || draft.days[0];
}
function renderEditor() {
  const { draft } = state.editor;
  $("ed-plan-name").value = draft.name || "";
  renderSwitchSplit();
  const tabs = $("ed-day-tabs");
  tabs.innerHTML = "";
  draft.days.forEach((day) => {
    const b = el("button", "daytab" + (day.key === state.editor.dayKey ? " active" : ""));
    b.type = "button";
    b.append(el("small", null, day.title), document.createTextNode(day.label));
    b.onclick = () => { state.editor.dayKey = day.key; renderEditor(); };
    tabs.append(b);
  });
  renderEditorDay();
}
function labeledInput(label, value, onInput) {
  const wrap = document.createElement("div");
  const l = el("label", "small", label);
  const inp = document.createElement("input");
  inp.type = "text";
  inp.value = value;
  inp.addEventListener("input", () => onInput(inp.value));
  wrap.append(l, inp);
  return wrap;
}
function labeledTextarea(label, value, onInput) {
  const wrap = document.createElement("div");
  const l = el("label", "small", label);
  const ta = document.createElement("textarea");
  ta.rows = 4;
  ta.value = value;
  ta.addEventListener("input", () => onInput(ta.value));
  wrap.append(l, ta);
  return wrap;
}
function stepper(label, value, min, max, step, onChange) {
  const wrap = document.createElement("div");
  wrap.append(el("label", "small", label));
  const row = el("div", "stepper");
  const minus = el("button", null, "−");
  minus.type = "button";
  const val = el("span", "val", String(value));
  const plus = el("button", null, "+");
  plus.type = "button";
  const apply = (v) => {
    v = Math.max(min, Math.min(max, v));
    val.textContent = v;
    onChange(v);
  };
  minus.onclick = () => apply(parseInt(val.textContent, 10) - step);
  plus.onclick = () => apply(parseInt(val.textContent, 10) + step);
  row.append(minus, val, plus);
  wrap.append(row);
  return wrap;
}
function renderEditorDay() {
  const day = editorDay();
  const body = $("ed-day-body");
  body.innerHTML = "";
  const grid = el("div", "ed-grid");
  grid.append(
    labeledInput("Day title", day.title, (v) => { day.title = v; }),
    labeledInput("Day label", day.label, (v) => { day.label = v; }),
  );
  const note = labeledInput("Warm-up note (optional)", day.note || "", (v) => { day.note = v || null; });
  note.classList.add("full");
  grid.append(note);
  const fin = labeledInput("Finisher (optional)", day.finisher || "", (v) => { day.finisher = v || null; });
  fin.classList.add("full");
  grid.append(fin);
  body.append(grid);
  day.exercises.forEach((ex, idx) => body.append(renderExerciseRow(day, ex, idx)));
  const add = el("button", "btn small ghost", "+ Add exercise");
  add.type = "button";
  add.onclick = () => { day.exercises.push(blankExercise()); renderEditorDay(); };
  body.append(add);
}

function renderExerciseRow(day, ex, idx) {
  const row = el("div", "ed-row");
  const top = el("div", "row-top");
  const name = document.createElement("input");
  name.type = "text";
  name.placeholder = "Exercise name";
  name.value = ex.name || "";
  name.setAttribute("list", "ex-suggestions");
  name.addEventListener("input", () => { ex.name = name.value; });
  const del = el("button", "btn small danger-ghost", "✕");
  del.type = "button";
  del.setAttribute("aria-label", "Delete exercise");
  del.onclick = () => { day.exercises.splice(idx, 1); renderEditorDay(); };
  top.append(name, del);
  row.append(top);

  const grid = el("div", "ed-grid");
  grid.append(stepper("Sets", ex.sets, 1, 10, 1, (v) => { ex.sets = v; }));

  const typeWrap = document.createElement("div");
  typeWrap.append(el("label", "small", "Reps or timed"));
  const seg = el("div", "seg");
  const repsBtn = el("button", null, "Reps");
  repsBtn.type = "button";
  const timedBtn = el("button", null, "Timed");
  timedBtn.type = "button";
  const timed = ex.duration_seconds != null;
  repsBtn.classList.toggle("on", !timed);
  timedBtn.classList.toggle("on", timed);
  seg.append(repsBtn, timedBtn);
  typeWrap.append(seg);
  grid.append(typeWrap);

  const repsWrap = document.createElement("div");
  repsWrap.append(el("label", "small", timed ? "Duration (seconds)" : "Reps min – max"));
  const repsRow = el("div", "stepper");
  if (timed) {
    const dur = document.createElement("input");
    dur.type = "number"; dur.min = "10"; dur.max = "300";
    dur.value = ex.duration_seconds ?? 30;
    dur.addEventListener("change", () => {
      ex.duration_seconds = Math.max(10, Math.min(300, parseInt(dur.value, 10) || 30));
    });
    repsRow.append(dur);
  } else {
    const mn = document.createElement("input");
    mn.type = "number"; mn.min = "1"; mn.max = "30";
    mn.value = ex.reps_min ?? 10;
    mn.addEventListener("change", () => { ex.reps_min = Math.max(1, Math.min(30, parseInt(mn.value, 10) || 10)); });
    const mx = document.createElement("input");
    mx.type = "number"; mx.min = "1"; mx.max = "30";
    mx.value = ex.reps_max ?? 10;
    mx.addEventListener("change", () => { ex.reps_max = Math.max(1, Math.min(30, parseInt(mx.value, 10) || 10)); });
    repsRow.append(mn, document.createTextNode("–"), mx);
  }
  repsWrap.append(repsRow);
  grid.append(repsWrap);

  const restWrap = document.createElement("div");
  const restLabel = el("label", "small", `Rest: ${formatRest(ex.rest_seconds)}`);
  const restRow = el("div", "stepper");
  const rMinus = el("button", null, "−");
  rMinus.type = "button";
  const rVal = el("span", "val", `${ex.rest_seconds}s`);
  const rPlus = el("button", null, "+");
  rPlus.type = "button";
  const chips = el("div", "chips");
  const applyRest = (v) => {
    v = Math.max(0, Math.min(600, v));
    ex.rest_seconds = v;
    rVal.textContent = `${v}s`;
    restLabel.textContent = `Rest: ${formatRest(v)}`;
    chips.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", parseInt(c.dataset.v, 10) === v));
  };
  rMinus.onclick = () => applyRest(ex.rest_seconds - 15);
  rPlus.onclick = () => applyRest(ex.rest_seconds + 15);
  restRow.append(rMinus, rVal, rPlus);
  for (const p of REST_PRESETS) {
    const c = el("button", "chip" + (ex.rest_seconds === p ? " on" : ""), `${p}s`);
    c.type = "button";
    c.dataset.v = String(p);
    c.onclick = () => applyRest(p);
    chips.append(c);
  }
  restWrap.append(restLabel, restRow, chips);
  grid.append(restWrap);

  const modeWrap = document.createElement("div");
  modeWrap.append(el("label", "small", "Weight mode"));
  const modeSeg = el("div", "seg");
  for (const m of ["each", "bar", "stack", "bw"]) {
    const b = el("button", null, m);
    b.type = "button";
    b.classList.toggle("on", ex.mode === m);
    b.title = modeLabel(m);
    b.onclick = () => {
      ex.mode = m;
      modeSeg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    };
    modeSeg.append(b);
  }
  modeWrap.append(modeSeg);
  grid.append(modeWrap);

  const targetWrap = labeledInput("Target muscles (optional)", ex.target || "", (v) => { ex.target = v || null; });
  targetWrap.classList.add("full");
  grid.append(targetWrap);
  row.append(grid);

  const details = el("details", "ed-details");
  const summary = el("summary", null, "Details: demo, cue, beginner hint, how to, alt version");
  const fields = el("div", "fields");
  fields.append(
    labeledInput("Demo URL (optional, YouTube or .gif/.mp4)", ex.demo_url || "", (v) => { ex.demo_url = v || null; }),
    labeledInput("Cue (optional, one line)", ex.cue || "", (v) => { ex.cue = v || null; }),
    labeledInput("Beginner hint (optional, e.g. Start light: 20–30 lb each hand)", ex.beginner || "", (v) => { ex.beginner = v || null; }),
    labeledTextarea("How to steps (optional, one step per line, max 6)", stepsToText(ex.steps), (v) => { ex.steps = parseStepsText(v); }),
    labeledInput("Avoid (optional, the one common mistake)", ex.avoid || "", (v) => { ex.avoid = v || null; }),
    labeledInput("Alt version label (optional, e.g. Smith machine version)", ex.alt?.label || "", (v) => {
      if (!v && !ex.alt?.demo_url) ex.alt = null;
      else ex.alt = { label: v, demo_url: ex.alt?.demo_url || "" };
    }),
    labeledInput("Alt version demo URL (required if label set)", ex.alt?.demo_url || "", (v) => {
      if (!v && !ex.alt?.label) ex.alt = null;
      else ex.alt = { label: ex.alt?.label || "", demo_url: v };
    }),
  );
  details.append(summary, fields);
  row.append(details);

  repsBtn.onclick = () => {
    if (ex.duration_seconds != null) {
      ex.duration_seconds = null; ex.reps_min = 10; ex.reps_max = 10;
      renderEditorDay();
    }
  };
  timedBtn.onclick = () => {
    if (ex.duration_seconds == null) {
      ex.reps_min = null; ex.reps_max = null; ex.duration_seconds = 30;
      renderEditorDay();
    }
  };

  const actions = el("div", "row-actions");
  const up = el("button", null, "↑ Move up");
  up.type = "button";
  up.disabled = idx === 0;
  up.onclick = () => {
    [day.exercises[idx - 1], day.exercises[idx]] = [day.exercises[idx], day.exercises[idx - 1]];
    renderEditorDay();
  };
  const down = el("button", null, "↓ Move down");
  down.type = "button";
  down.disabled = idx === day.exercises.length - 1;
  down.onclick = () => {
    [day.exercises[idx + 1], day.exercises[idx]] = [day.exercises[idx], day.exercises[idx + 1]];
    renderEditorDay();
  };
  const dup = el("button", null, "⧉ Duplicate");
  dup.type = "button";
  dup.onclick = () => {
    const copy = JSON.parse(JSON.stringify(ex));
    copy.name = copy.name ? `${copy.name} (copy)` : "";
    day.exercises.splice(idx + 1, 0, copy);
    renderEditorDay();
  };
  actions.append(up, down, dup);
  row.append(actions);
  return row;
}

$("ed-plan-name").addEventListener("input", () => {
  if (state.editor) state.editor.draft.name = $("ed-plan-name").value;
});
$("ed-add-day").addEventListener("click", () => {
  const { draft } = state.editor;
  if (draft.days.length >= 7) { showToast("A plan has at most 7 days."); return; }
  let n = draft.days.length + 1;
  let key = `d${n}`;
  while (draft.days.some((d) => d.key === key)) { n += 1; key = `d${n}`; }
  draft.days.push({ key, label: `Day ${n}`, title: "New day", note: null, exercises: [blankExercise()], finisher: null });
  state.editor.dayKey = key;
  renderEditor();
});
$("ed-del-day").addEventListener("click", () => {
  const { draft } = state.editor;
  if (draft.days.length <= 1) { showToast("A plan needs at least 1 day."); return; }
  const day = editorDay();
  if (!window.confirm(`Delete ${day.label} (${day.title}) with its ${day.exercises.length} exercises?`)) return;
  draft.days = draft.days.filter((d) => d.key !== day.key);
  state.editor.dayKey = draft.days[0].key;
  renderEditor();
});
$("ed-cancel").addEventListener("click", async () => {
  state.editor = null;
  await loadPlanAndProgress();
});
function showEditorErrors(errors) {
  const box = $("ed-errors");
  const list = $("ed-errors-list");
  list.innerHTML = "";
  for (const e of errors) {
    list.append(el("li", null, `${e.path || "(plan)"}: ${e.message}`));
  }
  box.classList.remove("hidden");
  window.scrollTo({ top: 0 });
}
async function validateWithServer(plan) {
  const { status, data } = await api("/api/me/plan", {
    method: "POST",
    body: JSON.stringify({ plan, dry_run: true }),
  });
  if (status === 200 && data && data.ok) return { ok: true, errors: [] };
  return { ok: false, errors: (data && data.errors) || [{ path: "", message: "validation failed" }] };
}
$("ed-save").addEventListener("click", async () => {
  const draft = state.editor.draft;
  draft.name = $("ed-plan-name").value.trim();
  const client = validatePlanClient(draft);
  if (!client.ok) { showEditorErrors(client.errors); return; }
  $("ed-errors").classList.add("hidden");
  const btn = $("ed-save");
  btn.disabled = true;
  try {
    const server = await validateWithServer(draft);
    if (!server.ok) { showEditorErrors(server.errors); return; }
    openPreview(draft);
  } catch {
    showBanner("Couldn't reach the server to validate the plan. Try again.");
  } finally {
    btn.disabled = false;
  }
});

// ---------- JSON import ----------
$("import-copy-prompt").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const original = btn.textContent;
  const txt = buildImportPrompt();
  try {
    if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error("no clipboard");
    await navigator.clipboard.writeText(txt);
    btn.textContent = "✓ Copied — paste into your AI";
    showToast("Prompt copied. Paste it into your AI with your plan.");
    setTimeout(() => { btn.textContent = original; }, 3000);
  } catch {
    const fb = $("import-prompt-fallback");
    fb.innerHTML = '<div class="tele-msg" style="margin-top:12px">Select all &amp; copy, then paste into any AI:<textarea rows="10" readonly></textarea></div>';
    const ta = fb.querySelector("textarea");
    ta.value = txt;
    ta.focus();
    ta.select();
  }
});
$("import-file-btn").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0];
  if (f) $("import-text").value = await f.text();
});
$("import-validate").addEventListener("click", async () => {
  const errEl = $("import-error");
  errEl.classList.add("hidden");
  let parsed;
  try {
    parsed = JSON.parse($("import-text").value);
  } catch (e) {
    errEl.textContent = `Not valid JSON: ${e.message}`;
    errEl.classList.remove("hidden");
    return;
  }
  const loadIntoEditor = (errors) => {
    const slot = state.editor ? state.editor.slot : state.slot;
    state.editor = { draft: parsed, dayKey: parsed.days && parsed.days[0] ? parsed.days[0].key : "d1", slot };
    renderEditor();
    showEditorErrors(errors);
    $("ed-form-section").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const client = validatePlanClient(parsed);
  if (!client.ok) { loadIntoEditor(client.errors); return; }
  const btn = $("import-validate");
  btn.disabled = true;
  try {
    const server = await validateWithServer(parsed);
    if (!server.ok) { loadIntoEditor(server.errors); return; }
    openPreview(parsed);
  } catch {
    errEl.textContent = "Couldn't reach the server to validate. Try again.";
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
  }
});

// ---------- preview -> confirm -> save ----------
function openPreview(plan) {
  state.previewPlan = JSON.parse(JSON.stringify(plan));
  state.previewDayKey = plan.days[0].key;
  const tabs = $("pv-day-tabs");
  tabs.innerHTML = "";
  plan.days.forEach((day) => {
    const b = el("button", "daytab" + (day.key === state.previewDayKey ? " active" : ""));
    b.type = "button";
    b.append(el("small", null, day.title), document.createTextNode(day.label));
    b.onclick = () => {
      state.previewDayKey = day.key;
      tabs.querySelectorAll(".daytab").forEach((x) => x.classList.toggle("active", x === b));
      renderPreviewDay(day);
    };
    tabs.append(b);
  });
  renderPreviewDay(plan.days[0]);
  showOnly("view-preview");
}
function renderPreviewDay(day) {
  const wrap = $("pv-day-content");
  wrap.innerHTML = "";
  const head = el("div", "day-head");
  head.append(el("div", "day-kicker", day.label));
  head.append(el("h3", "day-title", day.title));
  if (day.note) head.append(el("div", "day-note", day.note));
  wrap.append(head);
  day.exercises.forEach((ex, idx) => {
    const card = el("div", "card ex");
    const cardHead = el("div", "ex-head");
    cardHead.append(el("div", "idx", String(idx + 1).padStart(2, "0")));
    const imgSrc = muscleImageFor(ex.target);
    if (imgSrc) {
      const diag = el("div", "diagram");
      const img = document.createElement("img");
      img.className = "muscle";
      img.src = imgSrc;
      img.alt = `${muscleGroupFor(ex.target)} muscles`;
      img.loading = "lazy";
      diag.append(img);
      cardHead.append(diag);
    }
    const info = el("div", "ex-info");
    info.append(el("h3", "ex-name", ex.name));
    const metrics = el("div", "metrics");
    metrics.append(el("span", "pill sr", formatSetsReps(ex)));
    if (ex.rest_seconds > 0) metrics.append(el("span", "pill rest", `⏱ rest ${formatRest(ex.rest_seconds)}`));
    info.append(metrics);
    if (ex.target) info.append(el("div", "ex-target", ex.target));
    if (ex.cue) info.append(el("div", "ex-cue", ex.cue));
    if (ex.beginner) info.append(el("div", "beg", beginnerHintForUnit(ex.beginner, unit())));
    if (ex.demo_url) {
      const id = youtubeId(ex.demo_url);
      if (id) {
        const thumb = document.createElement("img");
        thumb.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
        thumb.alt = `${ex.name} demo thumbnail`;
        thumb.loading = "lazy";
        thumb.style.cssText = "width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px;margin-top:10px;border:1px solid var(--line2)";
        info.append(thumb);
      }
    }
    if (ex.alt) info.append(el("div", "demo-label", `Alt: ${ex.alt.label}`));
    cardHead.append(info);
    card.append(cardHead);
    const howto = buildHowto(ex);
    if (howto) {
      const actions = el("div", "actions");
      actions.append(howto.btn);
      card.append(actions, howto.drawer);
    }
    wrap.append(card);
  });
  if (day.finisher) {
    const f = el("div", "finisher");
    f.append(el("b", null, "Finisher "), document.createTextNode(day.finisher));
    wrap.append(f);
  }
}
$("pv-back").addEventListener("click", () => {
  if (state.editor) {
    showOnly("view-editor");
    renderEditor();
  } else {
    showOnly("view-tracker");
  }
});
$("pv-confirm").addEventListener("click", async () => {
  const plan = state.previewPlan;
  const btn = $("pv-confirm");
  btn.disabled = true;
  try {
    const { status, data } = await api("/api/me/plan", {
      method: "POST",
      body: JSON.stringify({ plan, slot: state.editor ? state.editor.slot : state.slot }),
    });
    if (status === 200 && data && data.ok) {
      state.previewPlan = null;
      state.editor = null;
      state.dayKey = null;
      state.progressCache = null;
      await loadPlanAndProgress();
      showToast("Plan saved.");
    } else if (data && data.errors) {
      showEditorErrors(data.errors);
      showOnly("view-editor");
    } else {
      showBanner("Couldn't save the plan. Please try again.");
    }
  } catch {
    showBanner("Couldn't reach the server to save. Try again.");
  } finally {
    btn.disabled = false;
  }
});

boot();
