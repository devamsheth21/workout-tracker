// app.js — workout-tracker frontend (vanilla JS, no build step).
// Talks only to this Worker's /api/* routes (same origin). The server is
// the source of truth: plan validation happens server-side (dry_run first,
// then save after the user confirms the preview). The client validator
// (js/validate.js) only gives inline feedback while editing.

import { validatePlanClient } from "./validate.js";
import {
  formatSetsReps,
  formatRest,
  formatDuration,
  modeLabel,
  muscleImageFor,
  muscleGroupFor,
  EXERCISE_SUGGESTIONS,
} from "./planfmt.js";

const $ = (id) => document.getElementById(id);
const REST_PRESETS = [45, 60, 90, 120];

const state = {
  me: null,
  plan: null, // current saved plan (v1 schema) or null
  visits: new Set(),
  stats: null,
  dayKey: null,
  todaySets: new Map(), // "exercise|set_no" -> {weight, reps, done}
  editor: null, // { draft, dayKey }
  previewPlan: null,
  apiDown: false,
};

function todayLocal(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function showOnly(id) {
  for (const v of ["view-login", "view-setup", "view-tracker", "view-editor", "view-preview"]) {
    $(v).classList.toggle("hidden", v !== id);
  }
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
  try {
    data = await res.json();
  } catch {
    data = null;
  }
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
    btn.onclick = () => {
      hideToast();
      onAction && onAction();
    };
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

// ---------- Auth ----------

async function boot() {
  try {
    const { status, data } = await api("/api/auth/me");
    if (status === 401) {
      showOnly("view-login");
      return;
    }
    if (!data || !data.ok) throw new Error("auth check failed");
    state.me = { email: data.email };
    $("user-email").textContent = data.email;
    $("user-box").classList.remove("hidden");
    await loadPlanAndProgress();
  } catch (e) {
    state.apiDown = true;
    showBanner("Couldn't reach the workout server. Check your connection and reload — your plan is safe on the server.");
    showOnly("view-login");
  }
}

async function loadPlanAndProgress() {
  const [planRes, statsRes] = await Promise.all([api("/api/me/plan"), api("/api/me/stats")]);
  state.plan = planRes.data && planRes.data.ok ? planRes.data.plan : null;
  state.stats = statsRes.data && statsRes.data.ok ? statsRes.data : null;
  const to = todayLocal();
  const from = new Date(Date.now() - 84 * 24 * 60 * 60 * 1000);
  const visitsRes = await api(`/api/me/visits?from=${todayLocal(from)}&to=${to}`);
  state.visits = new Set(visitsRes.data && visitsRes.data.ok ? visitsRes.data.visits : []);
  if (!state.plan) {
    showOnly("view-setup");
    return;
  }
  state.dayKey = state.plan.days[0].key;
  renderTracker();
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
        // Dev mode only: the server has no email provider configured.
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

// ---------- Setup (no plan yet) ----------

$("use-starter-btn").addEventListener("click", async () => {
  const btn = $("use-starter-btn");
  btn.disabled = true;
  try {
    const res = await fetch("/starter-plan.json");
    const starter = await res.json();
    const { status, data } = await api("/api/me/plan", {
      method: "POST",
      body: JSON.stringify({ plan: starter }),
    });
    if (status === 200 && data && data.ok) {
      await loadPlanAndProgress();
      showToast("Starter plan saved — welcome!");
    } else {
      showBanner("Couldn't save the starter plan. Please reload and try again.");
    }
  } catch {
    showBanner("Couldn't load the starter plan. Check your connection and try again.");
  } finally {
    btn.disabled = false;
  }
});

$("build-own-btn").addEventListener("click", async () => {
  const res = await fetch("/starter-plan.json");
  const starter = await res.json();
  openEditor(starter); // start from the starter plan, edit in place
});

// ---------- Tracker ----------

function renderTracker() {
  const plan = state.plan;
  $("stat-streak").textContent = state.stats ? state.stats.streak : "–";
  $("stat-visits").textContent = state.stats ? state.stats.total_visits : "–";
  renderHeatmap();
  const tabs = $("day-tabs");
  tabs.innerHTML = "";
  plan.days.forEach((day) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "daytab" + (day.key === state.dayKey ? " active" : "");
    b.setAttribute("role", "tab");
    b.textContent = day.label;
    b.onclick = () => {
      state.dayKey = day.key;
      openDay(day.key);
    };
    tabs.append(b);
  });
  openDay(state.dayKey);
}

function renderHeatmap() {
  const el = $("heatmap");
  el.innerHTML = "";
  const today = todayLocal();
  for (let i = 83; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
    const ds = todayLocal(d);
    const cell = document.createElement("div");
    cell.className = "cell" + (state.visits.has(ds) ? " hit" : "") + (ds === today ? " today" : "");
    cell.title = ds + (state.visits.has(ds) ? " — gym" : "");
    el.append(cell);
  }
  $("heatmap-note").textContent = "Last 12 weeks — green is a gym day, the ring is today.";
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
  } catch {
    /* sets stay empty; logging will retry on change */
  }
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
  // Hybrid tracking: opening a day auto-logs a visit for today.
  const today = todayLocal();
  const already = state.visits.has(today);
  try {
    await api("/api/me/visits", { method: "POST", body: JSON.stringify({ date: today }) });
  } catch {
    /* visit will be retried next open; nothing is lost */
  }
  if (!already) {
    state.visits.add(today);
    renderHeatmap();
    if (state.stats) state.stats.total_visits += 1;
    $("stat-visits").textContent = state.stats ? state.stats.total_visits : "–";
    showToast("Visit logged for today", "Undo", async () => {
      await api(`/api/me/visits?date=${today}`, { method: "DELETE" });
      state.visits.delete(today);
      renderHeatmap();
      if (state.stats) state.stats.total_visits -= 1;
      $("stat-visits").textContent = state.stats ? state.stats.total_visits : "–";
    });
  }
}

function youtubeEmbedUrl(demoUrl) {
  try {
    const u = new URL(demoUrl);
    if (u.hostname.endsWith("youtube.com") && u.searchParams.get("v")) {
      return `https://www.youtube-nocookie.com/embed/${u.searchParams.get("v")}`;
    }
    if (u.hostname === "youtu.be") return `https://www.youtube-nocookie.com/embed/${u.pathname.slice(1)}`;
  } catch {
    return null;
  }
  return null;
}

function renderDay(day) {
  const wrap = $("day-content");
  wrap.innerHTML = "";
  if (day.note) {
    const n = document.createElement("p");
    n.className = "small";
    n.textContent = day.note;
    wrap.append(n);
  }
  day.exercises.forEach((ex) => {
    const card = document.createElement("div");
    card.className = "card ex";
    const head = document.createElement("div");
    head.className = "ex-head";
    const imgSrc = muscleImageFor(ex.target);
    if (imgSrc) {
      const img = document.createElement("img");
      img.className = "muscle";
      img.src = imgSrc;
      img.alt = `${muscleGroupFor(ex.target)} muscles`;
      img.loading = "lazy";
      head.append(img);
    }
    const info = document.createElement("div");
    info.className = "ex-info";
    const name = document.createElement("div");
    name.className = "ex-name";
    name.textContent = ex.name;
    info.append(name);
    const meta = document.createElement("div");
    meta.className = "ex-meta";
    meta.textContent = `${formatSetsReps(ex)} · rest ${formatRest(ex.rest_seconds)} · ${modeLabel(ex.mode)}`;
    info.append(meta);
    if (ex.target) {
      const t = document.createElement("div");
      t.className = "ex-target";
      t.textContent = ex.target;
      info.append(t);
    }
    if (ex.cue) {
      const c = document.createElement("div");
      c.className = "ex-cue";
      c.textContent = ex.cue;
      info.append(c);
    }
    const pr = state.stats && state.stats.prs && state.stats.prs[ex.name];
    if (pr) {
      const p = document.createElement("div");
      p.className = "pr";
      p.textContent = `PR: ${pr.weight} lb × ${pr.reps ?? "–"} (${pr.date})`;
      info.append(p);
    }
    if (ex.demo_url) {
      const embed = youtubeEmbedUrl(ex.demo_url);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "demo-toggle";
      btn.textContent = "▶ Watch demo";
      const frame = document.createElement("div");
      frame.className = "demo-frame hidden";
      btn.onclick = () => {
        if (frame.classList.contains("hidden")) {
          if (embed) {
            frame.innerHTML = "";
            const ifr = document.createElement("iframe");
            ifr.src = embed;
            ifr.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
            ifr.allowFullscreen = true;
            ifr.title = `${ex.name} demo`;
            frame.append(ifr);
          } else {
            frame.innerHTML = "";
            const a = document.createElement("a");
            a.href = ex.demo_url;
            a.target = "_blank";
            a.rel = "noopener";
            a.textContent = "Open demo";
            frame.append(a);
          }
          frame.classList.remove("hidden");
          btn.textContent = "▽ Hide demo";
        } else {
          frame.classList.add("hidden");
          frame.innerHTML = "";
          btn.textContent = "▶ Watch demo";
        }
      };
      info.append(btn, frame);
    }
    head.append(info);
    card.append(head);
    card.append(renderSetRows(day, ex));
    wrap.append(card);
  });
  if (day.finisher) {
    const f = document.createElement("div");
    f.className = "card";
    f.innerHTML = "";
    const b = document.createElement("b");
    b.textContent = "Finisher: ";
    f.append(b, document.createTextNode(day.finisher));
    wrap.append(f);
  }
}

function renderSetRows(day, ex) {
  const box = document.createElement("div");
  box.className = "sets";
  const timed = ex.duration_seconds != null;
  for (let i = 1; i <= ex.sets; i++) {
    const saved = state.todaySets.get(`${ex.name}|${i}`) || {};
    const row = document.createElement("div");
    row.className = "set-row" + (saved.done ? " done" : "");
    const no = document.createElement("span");
    no.className = "set-no";
    no.textContent = i;
    row.append(no);
    const wLabel = document.createElement("label");
    wLabel.textContent = "lb";
    const w = document.createElement("input");
    w.type = "number";
    w.min = "0";
    w.step = "0.5";
    w.inputMode = "decimal";
    w.placeholder = ex.mode === "bw" ? "added" : "weight";
    w.value = saved.weight ?? "";
    w.setAttribute("aria-label", `Set ${i} weight in lb`);
    const rLabel = document.createElement("label");
    rLabel.textContent = timed ? "sec" : "reps";
    const r = document.createElement("input");
    r.type = "number";
    r.min = "0";
    r.step = "1";
    r.inputMode = "numeric";
    r.placeholder = timed ? String(ex.duration_seconds) : String(ex.reps_max ?? ex.reps_min ?? "");
    r.value = saved.reps ?? "";
    r.setAttribute("aria-label", `Set ${i} ${timed ? "seconds" : "reps"}`);
    const done = document.createElement("input");
    done.type = "checkbox";
    done.className = "done";
    done.checked = !!saved.done;
    done.setAttribute("aria-label", `Set ${i} done`);
    const save = async () => {
      const weight = w.value === "" ? null : parseFloat(w.value);
      const reps = r.value === "" ? null : parseInt(r.value, 10);
      const payload = {
        date: todayLocal(),
        day_key: day.key,
        exercise: ex.name,
        set_no: i,
        weight: Number.isFinite(weight) ? weight : null,
        reps: Number.isInteger(reps) ? reps : null,
        done: done.checked ? 1 : 0,
      };
      row.classList.toggle("done", done.checked);
      const { ok } = await api("/api/me/sets", { method: "POST", body: JSON.stringify(payload) });
      if (ok) state.todaySets.set(`${ex.name}|${i}`, { ...payload, weight: payload.weight, reps: payload.reps });
    };
    w.addEventListener("change", save);
    r.addEventListener("change", save);
    done.addEventListener("change", save);
    row.append(wLabel, w, rLabel, r, done);
    box.append(row);
  }
  return box;
}

$("edit-plan-btn").addEventListener("click", () => {
  openEditor(state.plan);
});

// ---------- Plan editor (P1) ----------

function blankExercise() {
  return {
    name: "",
    sets: 3,
    reps_min: 10,
    reps_max: 10,
    duration_seconds: null,
    rest_seconds: 60,
    mode: "each",
    demo_url: null,
    target: "",
    cue: "",
  };
}

function openEditor(plan) {
  const draft = JSON.parse(JSON.stringify(plan));
  state.editor = { draft, dayKey: draft.days[0].key };
  ensureSuggestionsList();
  $("import-panel").classList.add("hidden");
  $("import-text").value = "";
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
  const tabs = $("ed-day-tabs");
  tabs.innerHTML = "";
  draft.days.forEach((day) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "daytab" + (day.key === state.editor.dayKey ? " active" : "");
    b.textContent = day.label;
    b.onclick = () => {
      state.editor.dayKey = day.key;
      renderEditor();
    };
    tabs.append(b);
  });
  renderEditorDay();
}

function renderEditorDay() {
  const day = editorDay();
  const body = $("ed-day-body");
  body.innerHTML = "";
  const grid = document.createElement("div");
  grid.className = "ed-grid";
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

  day.exercises.forEach((ex, idx) => {
    body.append(renderExerciseRow(day, ex, idx));
  });
  const add = document.createElement("button");
  add.type = "button";
  add.className = "btn small ghost";
  add.textContent = "+ Add exercise";
  add.onclick = () => {
    day.exercises.push(blankExercise());
    renderEditorDay();
  };
  body.append(add);
}

function labeledInput(label, value, onInput) {
  const wrap = document.createElement("div");
  const l = document.createElement("label");
  l.className = "small";
  l.textContent = label;
  const inp = document.createElement("input");
  inp.type = "text";
  inp.value = value;
  inp.addEventListener("input", () => onInput(inp.value));
  wrap.append(l, inp);
  return wrap;
}

function stepper(label, value, min, max, step, onChange) {
  const wrap = document.createElement("div");
  const l = document.createElement("label");
  l.className = "small";
  l.textContent = label;
  const row = document.createElement("div");
  row.className = "stepper";
  const minus = document.createElement("button");
  minus.type = "button";
  minus.textContent = "−";
  const val = document.createElement("span");
  val.className = "val";
  val.textContent = value;
  const plus = document.createElement("button");
  plus.type = "button";
  plus.textContent = "+";
  const apply = (v) => {
    v = Math.max(min, Math.min(max, v));
    val.textContent = v;
    onChange(v);
  };
  minus.onclick = () => apply(parseInt(val.textContent, 10) - step);
  plus.onclick = () => apply(parseInt(val.textContent, 10) + step);
  row.append(minus, val, plus);
  wrap.append(l, row);
  return wrap;
}

function renderExerciseRow(day, ex, idx) {
  const row = document.createElement("div");
  row.className = "ed-row";
  const top = document.createElement("div");
  top.className = "row-top";
  const name = document.createElement("input");
  name.type = "text";
  name.placeholder = "Exercise name";
  name.value = ex.name || "";
  name.setAttribute("list", "ex-suggestions");
  name.addEventListener("input", () => { ex.name = name.value; });
  top.append(name);
  const del = document.createElement("button");
  del.type = "button";
  del.className = "btn small danger-ghost";
  del.textContent = "✕";
  del.setAttribute("aria-label", "Delete exercise");
  del.onclick = () => {
    day.exercises.splice(idx, 1);
    renderEditorDay();
  };
  top.append(del);
  row.append(top);

  const grid = document.createElement("div");
  grid.className = "ed-grid";
  grid.append(stepper("Sets", ex.sets, 1, 10, 1, (v) => { ex.sets = v; }));
  // Reps / timed toggle + fields
  const typeWrap = document.createElement("div");
  const typeLabel = document.createElement("label");
  typeLabel.className = "small";
  typeLabel.textContent = "Reps or timed";
  const seg = document.createElement("div");
  seg.className = "seg";
  const repsBtn = document.createElement("button");
  repsBtn.type = "button";
  repsBtn.textContent = "Reps";
  const timedBtn = document.createElement("button");
  timedBtn.type = "button";
  timedBtn.textContent = "Timed";
  const timed = ex.duration_seconds != null;
  repsBtn.classList.toggle("on", !timed);
  timedBtn.classList.toggle("on", timed);
  seg.append(repsBtn, timedBtn);
  typeWrap.append(typeLabel, seg);
  grid.append(typeWrap);

  const repsWrap = document.createElement("div");
  const repsLabel = document.createElement("label");
  repsLabel.className = "small";
  repsLabel.textContent = timed ? "Duration (seconds)" : "Reps min – max";
  const repsRow = document.createElement("div");
  repsRow.className = "stepper";
  if (timed) {
    const dur = document.createElement("input");
    dur.type = "number";
    dur.min = "10";
    dur.max = "300";
    dur.value = ex.duration_seconds ?? 30;
    dur.addEventListener("change", () => {
      ex.duration_seconds = Math.max(10, Math.min(300, parseInt(dur.value, 10) || 30));
    });
    repsRow.append(dur);
  } else {
    const mn = document.createElement("input");
    mn.type = "number";
    mn.min = "1";
    mn.max = "30";
    mn.value = ex.reps_min ?? 10;
    mn.addEventListener("change", () => { ex.reps_min = Math.max(1, Math.min(30, parseInt(mn.value, 10) || 10)); });
    const mx = document.createElement("input");
    mx.type = "number";
    mx.min = "1";
    mx.max = "30";
    mx.value = ex.reps_max ?? 10;
    mx.addEventListener("change", () => { ex.reps_max = Math.max(1, Math.min(30, parseInt(mx.value, 10) || 10)); });
    repsRow.append(mn, document.createTextNode("–"), mx);
  }
  repsWrap.append(repsLabel, repsRow);
  grid.append(repsWrap);

  const restWrap = document.createElement("div");
  const restLabel = document.createElement("label");
  restLabel.className = "small";
  restLabel.textContent = `Rest: ${formatRest(ex.rest_seconds)}`;
  const restRow = document.createElement("div");
  restRow.className = "stepper";
  const rMinus = document.createElement("button");
  rMinus.type = "button";
  rMinus.textContent = "−";
  const rVal = document.createElement("span");
  rVal.className = "val";
  rVal.textContent = `${ex.rest_seconds}s`;
  const rPlus = document.createElement("button");
  rPlus.type = "button";
  rPlus.textContent = "+";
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
  const chips = document.createElement("div");
  chips.className = "chips";
  for (const p of REST_PRESETS) {
    const c = document.createElement("button");
    c.type = "button";
    c.className = "chip" + (ex.rest_seconds === p ? " on" : "");
    c.dataset.v = String(p);
    c.textContent = `${p}s`;
    c.onclick = () => applyRest(p);
    chips.append(c);
  }
  restWrap.append(restLabel, restRow, chips);
  grid.append(restWrap);

  const modeWrap = document.createElement("div");
  const modeLabelEl = document.createElement("label");
  modeLabelEl.className = "small";
  modeLabelEl.textContent = "Weight mode";
  const modeSeg = document.createElement("div");
  modeSeg.className = "seg";
  for (const m of ["each", "bar", "stack", "bw"]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = m;
    b.classList.toggle("on", ex.mode === m);
    b.title = modeLabel(m);
    b.onclick = () => {
      ex.mode = m;
      modeSeg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    };
    modeSeg.append(b);
  }
  modeWrap.append(modeLabelEl, modeSeg);
  grid.append(modeWrap);

  const targetWrap = labeledInput("Target muscles (optional)", ex.target || "", (v) => { ex.target = v || null; });
  targetWrap.classList.add("full");
  grid.append(targetWrap);
  row.append(grid);

  const details = document.createElement("details");
  details.className = "ed-details";
  const summary = document.createElement("summary");
  summary.textContent = "Details: demo link + cue";
  const fields = document.createElement("div");
  fields.className = "fields";
  fields.append(
    labeledInput("Demo URL (optional, YouTube or .gif/.mp4)", ex.demo_url || "", (v) => { ex.demo_url = v || null; }),
    labeledInput("Cue (optional, one line)", ex.cue || "", (v) => { ex.cue = v || null; }),
  );
  details.append(summary, fields);
  row.append(details);

  repsBtn.onclick = () => {
    if (ex.duration_seconds != null) {
      ex.duration_seconds = null;
      ex.reps_min = 10;
      ex.reps_max = 10;
      renderEditorDay();
    }
  };
  timedBtn.onclick = () => {
    if (ex.duration_seconds == null) {
      ex.reps_min = null;
      ex.reps_max = null;
      ex.duration_seconds = 30;
      renderEditorDay();
    }
  };

  const actions = document.createElement("div");
  actions.className = "row-actions";
  const up = document.createElement("button");
  up.type = "button";
  up.textContent = "↑ Move up";
  up.disabled = idx === 0;
  up.onclick = () => {
    [day.exercises[idx - 1], day.exercises[idx]] = [day.exercises[idx], day.exercises[idx - 1]];
    renderEditorDay();
  };
  const down = document.createElement("button");
  down.type = "button";
  down.textContent = "↓ Move down";
  down.disabled = idx === day.exercises.length - 1;
  down.onclick = () => {
    [day.exercises[idx + 1], day.exercises[idx]] = [day.exercises[idx], day.exercises[idx + 1]];
    renderEditorDay();
  };
  const dup = document.createElement("button");
  dup.type = "button";
  dup.textContent = "⧉ Duplicate";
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
  if (draft.days.length >= 7) {
    showToast("A plan has at most 7 days.");
    return;
  }
  let n = draft.days.length + 1;
  let key = `d${n}`;
  while (draft.days.some((d) => d.key === key)) {
    n += 1;
    key = `d${n}`;
  }
  draft.days.push({
    key,
    label: `Day ${n}`,
    title: "New day",
    note: null,
    exercises: [blankExercise()],
    finisher: null,
  });
  state.editor.dayKey = key;
  renderEditor();
});

$("ed-del-day").addEventListener("click", () => {
  const { draft } = state.editor;
  if (draft.days.length <= 1) {
    showToast("A plan needs at least 1 day.");
    return;
  }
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
    const li = document.createElement("li");
    li.textContent = `${e.path || "(plan)"}: ${e.message}`;
    list.append(li);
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
  if (!client.ok) {
    showEditorErrors(client.errors);
    return;
  }
  $("ed-errors").classList.add("hidden");
  const btn = $("ed-save");
  btn.disabled = true;
  try {
    const server = await validateWithServer(draft);
    if (!server.ok) {
      showEditorErrors(server.errors);
      return;
    }
    openPreview(draft);
  } catch {
    showBanner("Couldn't reach the server to validate the plan. Try again.");
  } finally {
    btn.disabled = false;
  }
});

// ---------- JSON import ----------

$("import-toggle").addEventListener("click", () => {
  $("import-panel").classList.toggle("hidden");
});

$("import-file-btn").addEventListener("click", () => $("import-file").click());

$("import-file").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  $("import-text").value = await f.text();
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
  const client = validatePlanClient(parsed);
  if (!client.ok) {
    // Load it into the editor so the user can fix the flagged fields there.
    state.editor = { draft: parsed, dayKey: parsed.days && parsed.days[0] ? parsed.days[0].key : "d1" };
    renderEditor();
    showEditorErrors(client.errors);
    return;
  }
  const btn = $("import-validate");
  btn.disabled = true;
  try {
    const server = await validateWithServer(parsed);
    if (!server.ok) {
      state.editor = { draft: parsed, dayKey: parsed.days[0].key };
      renderEditor();
      showEditorErrors(server.errors);
      return;
    }
    openPreview(parsed);
  } catch {
    errEl.textContent = "Couldn't reach the server to validate. Try again.";
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
  }
});

// ---------- Preview -> confirm -> save ----------

function openPreview(plan) {
  state.previewPlan = JSON.parse(JSON.stringify(plan));
  const tabs = $("pv-day-tabs");
  tabs.innerHTML = "";
  const firstKey = plan.days[0].key;
  state.previewDayKey = firstKey;
  plan.days.forEach((day) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "daytab" + (day.key === firstKey ? " active" : "");
    b.textContent = day.label;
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
  const title = document.createElement("h3");
  title.textContent = `${day.label} — ${day.title}`;
  wrap.append(title);
  if (day.note) {
    const n = document.createElement("p");
    n.className = "small";
    n.textContent = day.note;
    wrap.append(n);
  }
  day.exercises.forEach((ex) => {
    const card = document.createElement("div");
    card.className = "card ex";
    const head = document.createElement("div");
    head.className = "ex-head";
    const imgSrc = muscleImageFor(ex.target);
    if (imgSrc) {
      const img = document.createElement("img");
      img.className = "muscle";
      img.src = imgSrc;
      img.alt = `${muscleGroupFor(ex.target)} muscles`;
      img.loading = "lazy";
      head.append(img);
    }
    const info = document.createElement("div");
    info.className = "ex-info";
    const name = document.createElement("div");
    name.className = "ex-name";
    name.textContent = ex.name;
    info.append(name);
    const meta = document.createElement("div");
    meta.className = "ex-meta";
    meta.textContent = `${formatSetsReps(ex)} · rest ${formatRest(ex.rest_seconds)} · ${modeLabel(ex.mode)}`;
    info.append(meta);
    if (ex.target) {
      const t = document.createElement("div");
      t.className = "ex-target";
      t.textContent = ex.target;
      info.append(t);
    }
    if (ex.cue) {
      const c = document.createElement("div");
      c.className = "ex-cue";
      c.textContent = ex.cue;
      info.append(c);
    }
    if (ex.demo_url) {
      const a = document.createElement("a");
      a.href = ex.demo_url;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "Demo ↗";
      a.style.fontSize = "14px";
      info.append(a);
    }
    head.append(info);
    card.append(head);
    wrap.append(card);
  });
  if (day.finisher) {
    const f = document.createElement("div");
    f.className = "card";
    const b = document.createElement("b");
    b.textContent = "Finisher: ";
    f.append(b, document.createTextNode(day.finisher));
    wrap.append(f);
  }
}

$("pv-back").addEventListener("click", () => {
  // Back to the editor with the same draft (form edits the same object).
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
      body: JSON.stringify({ plan }),
    });
    if (status === 200 && data && data.ok) {
      state.previewPlan = null;
      state.editor = null;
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
