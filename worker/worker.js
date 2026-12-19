// worker.js — workout-tracker API (Cloudflare Worker + D1 + Static Assets).
//
// Auth: email magic link. Single-use tokens, 15-minute expiry. Session token
// in an HttpOnly, Secure, SameSite=Lax cookie with a sliding 90-day expiry:
// activity renews it, so active users stay signed in until they log out.
// The server stores
// only token hashes + user_id + expiry. user_id is derived from the cookie
// on every request and EVERY query is filtered by it; the browser never
// claims an identity.
//
// No secrets in this repo. Email sending uses Brevo (free tier, verified
// sender, no domain needed) via the BREVO_API_KEY secret, falling back to
// Resend via RESEND_API_KEY; see docs/deploy.md. In dev
// (ENVIRONMENT=dev) with no key, the magic link is logged to the console
// instead of emailed — never enable that in production.
//
// Routes (all under /api): see docs/api.md. Anything else is served from
// the static assets in web/ (Cloudflare Pages-style, via Workers Static
// Assets: wrangler.toml [assets]).

import { validatePlan } from "./validatePlan.js";
import { isAdminEmail, dayStr, fillDaySeries, funnelSteps } from "./adminStats.js";
import { SLOTS, isValidSlot, slotForPlanName, normalizeSlot } from "./slots.js";
import { validateFeedback, feedbackRateLimited, isValidFeedbackStatus } from "./feedback.js";

const SESSION_COOKIE = "session";
const SESSION_TTL_SECONDS = 90 * 24 * 60 * 60; // 90 days, sliding
const SESSION_RENEW_WHEN_REMAINING_SECONDS = 45 * 24 * 60 * 60; // renew past half-life
const MAGIC_LINK_TTL_MINUTES = 15;
const MAGIC_LINK_RATE_LIMIT_PER_HOUR = 5;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extraHeaders },
  });
}

function err(status, message, extra = {}) {
  return json({ ok: false, error: message, ...extra }, status);
}

function nowIso() {
  return new Date().toISOString();
}

function isoPlus(minutes) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomId() {
  return randomToken().slice(0, 24);
}

function parseCookies(request) {
  const out = {};
  const header = request.headers.get("Cookie");
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function sessionCookieHeader(raw, request, maxAgeSeconds) {
  const secure = new URL(request.url).protocol === "https:";
  return (
    `${SESSION_COOKIE}=${raw}; HttpOnly; ${secure ? "Secure; " : ""}SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`
  );
}

async function authUser(request, env) {
  const raw = parseCookies(request)[SESSION_COOKIE];
  if (!raw) return null;
  const hash = await sha256Hex(raw);
  const row = await env.DB.prepare(
    "SELECT s.user_id AS user_id, u.email AS email, s.expires_at AS expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
  )
    .bind(hash, nowIso())
    .first();
  return row
    ? { id: row.user_id, email: row.email, sessionRaw: raw, sessionHash: hash, sessionExpiresAt: row.expires_at }
    : null;
}

// Sliding session: if less than half the TTL remains, push the expiry out
// to a full TTL from now and re-issue the cookie. Active users therefore
// stay signed in indefinitely; only 90 days of inactivity (or logout)
// ends a session. Renewal failure never breaks the request.
async function maybeRenewSession(request, env, user, response) {
  const remainingMs = Date.parse(user.sessionExpiresAt) - Date.now();
  if (remainingMs >= SESSION_RENEW_WHEN_REMAINING_SECONDS * 1000) return response;
  try {
    const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
    await env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
      .bind(expiresAt, user.sessionHash)
      .run();
    const renewed = new Response(response.body, response);
    renewed.headers.set("Set-Cookie", sessionCookieHeader(user.sessionRaw, request, SESSION_TTL_SECONDS));
    return renewed;
  } catch (e) {
    console.error("session renewal failed", e);
    return response;
  }
}

function requireAuth(user) {
  return user ? null : err(401, "not_signed_in");
}

function isValidEmail(email) {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

function isValidDateStr(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
}

function parseFrom(from) {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from || "");
  if (m) return { name: m[1] || "Workout Tracker", email: m[2].trim() };
  return { name: "Workout Tracker", email: (from || "").trim() };
}

async function sendMagicLink(env, email, link) {
  const from = env.MAIL_FROM;
  const subject = "Your workout tracker sign-in link";
  const html = `<p>Tap the link below to sign in to your workout tracker. It works once and expires in ${MAGIC_LINK_TTL_MINUTES} minutes.</p><p><a href="${link}">${link}</a></p><p>If you did not ask for this, you can ignore this email.</p>`;
  const text = `Tap the link below to sign in to your workout tracker. It works once and expires in ${MAGIC_LINK_TTL_MINUTES} minutes.\n\n${link}\n\nIf you did not ask for this, you can ignore this email.`;
  if (env.BREVO_API_KEY && from) {
    // Brevo free tier: 300/day to any recipient from a single verified
    // sender address, no domain required.
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": env.BREVO_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ sender: parseFrom(from), to: [{ email }], subject, htmlContent: html, textContent: text }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("brevo send failed", res.status, body.slice(0, 500));
      throw new Error("email_send_failed");
    }
    return { sent: true };
  }
  if (env.RESEND_API_KEY && from) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: email, subject, html, text }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("resend send failed", res.status, body.slice(0, 500));
      throw new Error("email_send_failed");
    }
    return { sent: true };
  }
  if (env.ENVIRONMENT === "dev") {
    // Dev only: no email provider configured. Log the link so login can be
    // tested locally. NEVER enable this in production.
    console.log(`[dev] magic link for ${email}: ${link}`);
    return { sent: false, devLink: link };
  }
  throw new Error("email_not_configured");
}

function badLinkPage(message) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<body style="font-family:system-ui,sans-serif;background:#0b0c0f;color:#cbd5e1;display:grid;place-items:center;min-height:100vh;margin:0">` +
      `<main style="max-width:420px;padding:24px;text-align:center"><h1 style="color:#fb923c">Sign-in link problem</h1>` +
      `<p>${message}</p><p><a href="/" style="color:#fb923c">Go back and request a new link</a></p></main></body>`,
    { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}

async function handleRequestLink(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return err(400, "invalid_json");
  }
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isValidEmail(email)) return err(400, "invalid_email");
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const countRow = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM login_tokens WHERE email = ? AND created_at > ?",
  )
    .bind(email, hourAgo)
    .first();
  if ((countRow?.n ?? 0) >= MAGIC_LINK_RATE_LIMIT_PER_HOUR) {
    return err(429, "too_many_requests", { retry_after_seconds: 3600 });
  }
  // Clean up stale tokens for this email so the table stays small.
  await env.DB.prepare("DELETE FROM login_tokens WHERE email = ? AND (used = 1 OR expires_at <= ?)")
    .bind(email, nowIso())
    .run();

  const raw = randomToken();
  const hash = await sha256Hex(raw);
  await env.DB.prepare(
    "INSERT INTO login_tokens (email, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(email, hash, isoPlus(MAGIC_LINK_TTL_MINUTES), nowIso())
    .run();
  const link = `${new URL(request.url).origin}/api/auth/verify?token=${raw}`;
  try {
    const result = await sendMagicLink(env, email, link);
    return json({ ok: true, ...(result.devLink ? { devLink: result.devLink } : {}) });
  } catch (e) {
    console.error("request-link email error", e);
    if (e.message === "email_not_configured") {
      return err(500, "email_not_configured", {
        message: "Email sending is not configured on this deployment yet. See docs/deploy.md setup steps.",
      });
    }
    return err(500, "email_send_failed");
  }
}

async function handleVerify(request, env) {
  const token = new URL(request.url).searchParams.get("token") || "";
  if (!token) return badLinkPage("This sign-in link is missing its token. Request a new one.");
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT email FROM login_tokens WHERE token_hash = ? AND used = 0 AND expires_at > ?",
  )
    .bind(hash, nowIso())
    .first();
  if (!row) {
    return badLinkPage("This link is expired, already used, or invalid. Request a new one — links work once and last 15 minutes.");
  }
  await env.DB.prepare("UPDATE login_tokens SET used = 1 WHERE token_hash = ?").bind(hash).run();
  const email = row.email;
  let user = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (!user) {
    const id = randomId();
    await env.DB.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)").bind(id, email, nowIso()).run();
    user = { id };
  }
  const sessionRaw = randomToken();
  const sessionHash = await sha256Hex(sessionRaw);
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(sessionHash, user.id, new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(), nowIso())
    .run();
  return new Response(null, {
    status: 302,
    headers: { Location: "/", "Set-Cookie": sessionCookieHeader(sessionRaw, request, SESSION_TTL_SECONDS) },
  });
}

async function handleLogout(request, env) {
  const raw = parseCookies(request)[SESSION_COOKIE];
  if (raw) {
    const hash = await sha256Hex(raw);
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
  }
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookieHeader("", request, 0) });
}

// ---------- day-split slots (5/4/3/2) ----------
// Each account has four slots with one saved plan each; users.active_slot
// picks the live one. The legacy single-plan `plans` table is kept as a
// mirror of the active slot (admin stats + rollback read it).
//
// Pre-migration fallback: until docs/migration-2026-12-12-split-slots.sql
// is applied, split_plans / users.active_slot don't exist. Every slot query
// is feature-detected; without them the API behaves exactly as before
// (single plan in `plans`), with slot fields synthesized from the plan
// name so the new frontend still works — toggling just isn't persistent
// per slot during that brief window.
const slotsSupportCache = new WeakMap(); // per-DB, so tests can vary it
async function slotsSupported(env) {
  if (slotsSupportCache.has(env.DB)) return slotsSupportCache.get(env.DB);
  let supported;
  try {
    await env.DB.prepare("SELECT slot FROM split_plans LIMIT 1").first();
    await env.DB.prepare("SELECT active_slot FROM users LIMIT 1").first();
    supported = true;
  } catch {
    supported = false;
  }
  // Only cache the positive: once the migration lands, a live isolate
  // must notice without waiting to be recycled.
  if (supported) slotsSupportCache.set(env.DB, true);
  return supported;
}

async function legacyPlanRow(env, userId) {
  return env.DB.prepare("SELECT name, data_json, updated_at FROM plans WHERE user_id = ?")
    .bind(userId)
    .first();
}

async function saveLegacyPlan(env, userId, plan) {
  await env.DB.prepare(
    "INSERT INTO plans (user_id, name, data_json, updated_at) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, data_json = excluded.data_json, updated_at = excluded.updated_at",
  )
    .bind(userId, plan.name, JSON.stringify(plan), nowIso())
    .run();
}

// Returns { supported, activeSlot, rows: Map slot -> row } and lazily
// migrates a legacy-only plan into its slot (covers users created during
// the pre-migration window, after the migration lands).
async function loadSlots(env, user) {
  if (!(await slotsSupported(env))) {
    const legacy = await legacyPlanRow(env, user.id);
    const slot = legacy ? slotForPlanName(legacy.name) : "5";
    const rows = new Map();
    if (legacy) rows.set(slot, legacy);
    return { supported: false, activeSlot: slot, rows };
  }
  const { results } = await env.DB.prepare(
    "SELECT slot, name, data_json, updated_at FROM split_plans WHERE user_id = ?",
  )
    .bind(user.id)
    .all();
  const rows = new Map(results.map((r) => [r.slot, r]));
  const userRow = await env.DB.prepare("SELECT active_slot FROM users WHERE id = ?").bind(user.id).first();
  let activeSlot = normalizeSlot(userRow?.active_slot);
  if (rows.size === 0) {
    const legacy = await legacyPlanRow(env, user.id);
    if (legacy) {
      activeSlot = slotForPlanName(legacy.name);
      await env.DB.prepare(
        "INSERT OR IGNORE INTO split_plans (user_id, slot, name, data_json, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
        .bind(user.id, activeSlot, legacy.name, legacy.data_json, legacy.updated_at)
        .run();
      await env.DB.prepare("UPDATE users SET active_slot = ? WHERE id = ?").bind(activeSlot, user.id).run();
      rows.set(activeSlot, legacy);
    }
  }
  return { supported: true, activeSlot, rows };
}

function slotsSummary(rows) {
  return SLOTS.map((slot) => ({
    slot,
    name: rows.get(slot)?.name ?? null,
    has_plan: rows.has(slot),
  }));
}

async function handleGetPlan(request, env, user) {
  const { activeSlot, rows } = await loadSlots(env, user);
  const wanted = new URL(request.url).searchParams.get("slot");
  const slot = isValidSlot(wanted) ? wanted : activeSlot;
  const row = rows.get(slot) || null;
  return json({
    ok: true,
    plan: row ? JSON.parse(row.data_json) : null,
    name: row?.name ?? null,
    updated_at: row?.updated_at ?? null,
    slot,
    active_slot: activeSlot,
    slots: slotsSummary(rows),
  });
}

async function handlePostPlan(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return err(400, "invalid_json");
  }
  const plan = body?.plan;
  const dryRun = body?.dry_run === true;
  const result = validatePlan(plan);
  if (!result.ok) {
    return err(400, "invalid_plan", { errors: result.errors });
  }
  if (dryRun) return json({ ok: true, valid: true });
  // Atomic replace of one slot's plan. The old plan stays untouched until
  // this point: validation passed AND the client confirmed a preview.
  const { supported, activeSlot, rows } = await loadSlots(env, user);
  // No explicit slot: keep editing the active split — except a first-ever
  // save, which lands in the slot its template name belongs to.
  const slot = isValidSlot(body?.slot)
    ? body.slot
    : rows.size === 0
      ? slotForPlanName(plan.name)
      : activeSlot;
  if (supported) {
    await env.DB.prepare(
      "INSERT INTO split_plans (user_id, slot, name, data_json, updated_at) VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT(user_id, slot) DO UPDATE SET name = excluded.name, data_json = excluded.data_json, updated_at = excluded.updated_at",
    )
      .bind(user.id, slot, plan.name, JSON.stringify(plan), nowIso())
      .run();
    await env.DB.prepare("UPDATE users SET active_slot = ? WHERE id = ?").bind(slot, user.id).run();
  }
  // Mirror to the legacy table: it is the active plan as far as admin
  // stats and any rollback are concerned.
  await saveLegacyPlan(env, user.id, plan);
  return json({ ok: true, slot, active_slot: slot });
}

async function handlePostActiveSlot(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return err(400, "invalid_json");
  }
  const slot = body?.slot;
  if (!isValidSlot(slot)) return err(400, "invalid_slot");
  const { supported, rows } = await loadSlots(env, user);
  const row = rows.get(slot) || null;
  if (supported) {
    await env.DB.prepare("UPDATE users SET active_slot = ? WHERE id = ?").bind(slot, user.id).run();
    // Keep the legacy mirror pointing at the now-active plan. An untouched
    // slot has no plan yet; the client seeds the default template and
    // POSTs it, which mirrors then.
    if (row) await saveLegacyPlan(env, user.id, JSON.parse(row.data_json));
  }
  return json({
    ok: true,
    slot,
    active_slot: slot,
    plan: row ? JSON.parse(row.data_json) : null,
    name: row?.name ?? null,
    slots: slotsSummary(rows),
  });
}

async function handleGetVisits(request, env, user) {
  const params = new URL(request.url).searchParams;
  const to = params.get("to") || new Date().toISOString().slice(0, 10);
  const from =
    params.get("from") ||
    new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (!isValidDateStr(from) || !isValidDateStr(to)) return err(400, "invalid_date");
  const { results } = await env.DB.prepare(
    "SELECT date, kind FROM visits WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC, kind ASC",
  )
    .bind(user.id, from, to)
    .all();
  return json({ ok: true, visits: results.map((r) => ({ date: r.date, kind: r.kind })) });
}

async function handlePostVisit(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return err(400, "invalid_json");
  }
  const date = body?.date;
  const kind = body?.kind ?? "gym";
  if (!isValidDateStr(date)) return err(400, "invalid_date");
  if (kind !== "gym" && kind !== "activity") return err(400, "invalid_kind");
  // Idempotent per kind: opening the same day twice logs one gym visit;
  // a gym day and an activity day can coexist on the same date.
  await env.DB.prepare("INSERT OR IGNORE INTO visits (user_id, date, kind, created_at) VALUES (?, ?, ?, ?)")
    .bind(user.id, date, kind, nowIso())
    .run();
  return json({ ok: true, date, kind, logged: true });
}

async function handleDeleteVisit(request, env, user) {
  const params = new URL(request.url).searchParams;
  const date = params.get("date") || "";
  const kind = params.get("kind") || "gym";
  if (!isValidDateStr(date)) return err(400, "invalid_date");
  if (kind !== "gym" && kind !== "activity") return err(400, "invalid_kind");
  const res = await env.DB.prepare("DELETE FROM visits WHERE user_id = ? AND date = ? AND kind = ?")
    .bind(user.id, date, kind)
    .run();
  return json({ ok: true, deleted: res.meta?.changes ?? 0 });
}

async function handleGetBodyWeight(request, env, user) {
  const params = new URL(request.url).searchParams;
  const to = params.get("to") || new Date().toISOString().slice(0, 10);
  const from =
    params.get("from") ||
    new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (!isValidDateStr(from) || !isValidDateStr(to)) return err(400, "invalid_date");
  const { results } = await env.DB.prepare(
    "SELECT date, weight_lb FROM body_weights WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC",
  )
    .bind(user.id, from, to)
    .all();
  return json({ ok: true, entries: results.map((r) => ({ date: r.date, weight_lb: r.weight_lb })) });
}

async function handlePostBodyWeight(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return err(400, "invalid_json");
  }
  const { date, weight_lb } = body ?? {};
  if (!isValidDateStr(date)) return err(400, "invalid_date");
  if (typeof weight_lb !== "number" || !Number.isFinite(weight_lb) || weight_lb <= 0 || weight_lb > 1500) {
    return err(400, "invalid_weight");
  }
  // One entry per day; logging again the same day replaces it.
  await env.DB.prepare(
    "INSERT INTO body_weights (user_id, date, weight_lb, updated_at) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(user_id, date) DO UPDATE SET weight_lb = excluded.weight_lb, updated_at = excluded.updated_at",
  )
    .bind(user.id, date, weight_lb, nowIso())
    .run();
  return json({ ok: true, date, weight_lb });
}

async function handleDeleteBodyWeight(request, env, user) {
  const date = new URL(request.url).searchParams.get("date") || "";
  if (!isValidDateStr(date)) return err(400, "invalid_date");
  const res = await env.DB.prepare("DELETE FROM body_weights WHERE user_id = ? AND date = ?")
    .bind(user.id, date)
    .run();
  return json({ ok: true, deleted: res.meta?.changes ?? 0 });
}

async function handleGetSets(request, env, user) {
  const params = new URL(request.url).searchParams;
  const date = params.get("date");
  const exercise = params.get("exercise");
  if (date) {
    if (!isValidDateStr(date)) return err(400, "invalid_date");
    const { results } = await env.DB.prepare(
      "SELECT day_key, exercise, set_no, weight, reps, done FROM sets WHERE user_id = ? AND date = ? ORDER BY day_key, exercise, set_no",
    )
      .bind(user.id, date)
      .all();
    return json({ ok: true, sets: results });
  }
  if (exercise) {
    const { results } = await env.DB.prepare(
      "SELECT date, day_key, set_no, weight, reps, done FROM sets WHERE user_id = ? AND exercise = ? ORDER BY date DESC, set_no ASC LIMIT 100",
    )
      .bind(user.id, exercise)
      .all();
    return json({ ok: true, sets: results });
  }
  return err(400, "date_or_exercise_required");
}

async function handlePostSet(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return err(400, "invalid_json");
  }
  const { date, day_key, exercise, set_no, weight, reps, done } = body ?? {};
  if (!isValidDateStr(date)) return err(400, "invalid_date");
  if (typeof day_key !== "string" || !day_key) return err(400, "invalid_day_key");
  if (typeof exercise !== "string" || !exercise) return err(400, "invalid_exercise");
  if (!Number.isInteger(set_no) || set_no < 1 || set_no > 10) return err(400, "invalid_set_no");
  if (weight !== null && weight !== undefined && (typeof weight !== "number" || weight < 0 || weight > 2000)) {
    return err(400, "invalid_weight");
  }
  if (reps !== null && reps !== undefined && (!Number.isInteger(reps) || reps < 0 || reps > 500)) {
    return err(400, "invalid_reps");
  }
  await env.DB.prepare(
    "INSERT INTO sets (user_id, date, day_key, exercise, set_no, weight, reps, done, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(user_id, date, day_key, exercise, set_no) DO UPDATE SET weight = excluded.weight, reps = excluded.reps, done = excluded.done, updated_at = excluded.updated_at",
  )
    .bind(user.id, date, day_key, exercise, set_no, weight ?? null, reps ?? null, done ? 1 : 0, nowIso())
    .run();
  return json({ ok: true });
}

async function handleDeleteSet(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return err(400, "invalid_json");
  }
  const { date, day_key, exercise, set_no } = body ?? {};
  if (!isValidDateStr(date) || typeof day_key !== "string" || typeof exercise !== "string" || !Number.isInteger(set_no)) {
    return err(400, "invalid_request");
  }
  const res = await env.DB.prepare(
    "DELETE FROM sets WHERE user_id = ? AND date = ? AND day_key = ? AND exercise = ? AND set_no = ?",
  )
    .bind(user.id, date, day_key, exercise, set_no)
    .run();
  return json({ ok: true, deleted: res.meta?.changes ?? 0 });
}

async function handleStats(_request, env, user) {
  const { results: visitRows } = await env.DB.prepare(
    "SELECT date, kind FROM visits WHERE user_id = ? ORDER BY date DESC",
  )
    .bind(user.id)
    .all();
  // Streak counts any active day (gym or other activity); total_visits is
  // gym days only.
  const dates = new Set(visitRows.map((r) => r.date));
  const gymDates = new Set(visitRows.filter((r) => r.kind === "gym").map((r) => r.date));
  const activityDates = new Set(visitRows.filter((r) => r.kind === "activity").map((r) => r.date));
  // Streak: consecutive days ending today, or yesterday if today is not logged yet.
  let streak = 0;
  const cursor = new Date();
  if (!dates.has(cursor.toISOString().slice(0, 10))) cursor.setDate(cursor.getDate() - 1);
  while (dates.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  const { results: prRows } = await env.DB.prepare(
    "SELECT exercise, weight, reps, date FROM sets WHERE user_id = ? AND weight IS NOT NULL ORDER BY weight DESC",
  )
    .bind(user.id)
    .all();
  const prs = {};
  for (const r of prRows) {
    if (!prs[r.exercise]) prs[r.exercise] = { weight: r.weight, reps: r.reps, date: r.date };
  }
  // Most recent days with done sets, newest first — the client opens the
  // tracker on the next workout day after the latest one (see nextday.js).
  const { results: recentDone } = await env.DB.prepare(
    "SELECT date, day_key FROM sets WHERE user_id = ? AND done = 1 GROUP BY date, day_key ORDER BY date DESC, MAX(updated_at) DESC LIMIT 5",
  )
    .bind(user.id)
    .all();
  return json({ ok: true, streak, total_visits: gymDates.size, total_activity_days: activityDates.size, prs, recent_done_days: recentDone });
}

// Admin stats: product-wide aggregates for the owner only. Gated by the
// ADMIN_EMAILS allowlist (see adminStats.js); non-admins get 403 and no
// data. "Active" on a day = a visits row OR a sets row that day. Days are
// UTC (see dayStr). No per-user data beyond the recent-users list.
async function handleAdminStats(_request, env, user) {
  if (!isAdminEmail(env, user.email)) return err(403, "forbidden");
  const today = dayStr(0);
  const d7 = dayStr(-6);
  const d14 = dayStr(-13);
  const d28 = dayStr(-27);
  const one = async (sql, ...binds) => env.DB.prepare(sql).bind(...binds).first();
  const all = async (sql, ...binds) => (await env.DB.prepare(sql).bind(...binds).all()).results;

  const totals = await one(
    "SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM plans) AS plans, " +
      "(SELECT COUNT(*) FROM visits) AS visits, (SELECT COUNT(*) FROM sets) AS sets, " +
      "(SELECT COUNT(*) FROM sessions WHERE expires_at > ?) AS active_sessions",
    nowIso(),
  );
  const newUsers = await one(
    "SELECT SUM(CASE WHEN substr(created_at, 1, 10) = ? THEN 1 ELSE 0 END) AS today, " +
      "SUM(CASE WHEN substr(created_at, 1, 10) >= ? THEN 1 ELSE 0 END) AS last7 FROM users",
    today,
    d7,
  );
  const active = await one(
    "SELECT COUNT(DISTINCT CASE WHEN date = ? THEN user_id END) AS dau, " +
      "COUNT(DISTINCT CASE WHEN date >= ? THEN user_id END) AS wau, " +
      "COUNT(DISTINCT CASE WHEN date >= ? THEN user_id END) AS mau " +
      "FROM (SELECT user_id, date FROM visits UNION SELECT user_id, date FROM sets)",
    today,
    d7,
    d28,
  );
  const signupRows = await all(
    "SELECT substr(created_at, 1, 10) AS date, COUNT(*) AS n FROM users " +
      "WHERE substr(created_at, 1, 10) >= ? GROUP BY date ORDER BY date ASC",
    d14,
  );
  const visitRows = await all(
    "SELECT date, SUM(CASE WHEN kind = 'gym' THEN 1 ELSE 0 END) AS gym, " +
      "SUM(CASE WHEN kind = 'activity' THEN 1 ELSE 0 END) AS activity " +
      "FROM visits WHERE date >= ? GROUP BY date ORDER BY date ASC",
    d14,
  );
  const activeRows = await all(
    "SELECT date, COUNT(DISTINCT user_id) AS users " +
      "FROM (SELECT user_id, date FROM visits UNION SELECT user_id, date FROM sets) " +
      "WHERE date >= ? GROUP BY date ORDER BY date ASC",
    d14,
  );
  const funnel = await one(
    "SELECT (SELECT COUNT(*) FROM users) AS signed_up, (SELECT COUNT(*) FROM plans) AS has_plan, " +
      "(SELECT COUNT(DISTINCT user_id) FROM visits) AS logged_visit, " +
      "(SELECT COUNT(DISTINCT user_id) FROM sets) AS logged_set",
  );
  const planSplit = await all(
    "SELECT name, COUNT(*) AS n FROM plans GROUP BY name ORDER BY n DESC, name ASC",
  );
  const recentUsers = await all(
    "SELECT u.email AS email, u.created_at AS joined, p.name AS plan_name, " +
      "(SELECT MAX(date) FROM (SELECT date FROM visits WHERE user_id = u.id " +
      "UNION ALL SELECT date FROM sets WHERE user_id = u.id)) AS last_active " +
      "FROM users u LEFT JOIN plans p ON p.user_id = u.id ORDER BY u.created_at DESC LIMIT 20",
  );

  // Merge the two per-day activity queries into one dense 14-day series.
  const usersByDate = new Map(activeRows.map((r) => [r.date, r.users]));
  const activityMerged = visitRows.map((r) => ({ ...r, users: usersByDate.get(r.date) ?? 0 }));
  for (const r of activeRows) {
    if (!visitRows.some((v) => v.date === r.date)) {
      activityMerged.push({ date: r.date, gym: 0, activity: 0, users: r.users });
    }
  }

  return json({
    ok: true,
    today,
    totals: {
      users: totals.users,
      plans: totals.plans,
      visits: totals.visits,
      sets: totals.sets,
      active_sessions: totals.active_sessions,
    },
    new_users: { today: newUsers.today ?? 0, last7: newUsers.last7 ?? 0 },
    active: { dau: active.dau, wau: active.wau, mau: active.mau },
    signups_14d: fillDaySeries(signupRows, today, 14, ["n"]),
    activity_14d: fillDaySeries(activityMerged, today, 14, ["gym", "activity", "users"]),
    funnel: funnelSteps(funnel),
    plan_split: planSplit.map((r) => ({ name: r.name, n: r.n })),
    recent_users: recentUsers.map((r) => ({
      email: r.email,
      joined: r.joined,
      plan_name: r.plan_name ?? null,
      last_active: r.last_active ?? null,
    })),
  });
}


// ---------- feedback / feature-request queue ----------
// Signed-in users submit feedback; the owner triages it in the Admin
// screen. The feedback table arrives via
// docs/migration-2026-12-12-feedback.sql. Until it is applied the
// endpoints degrade cleanly: submit/status return 503
// feedback_unavailable ("try again shortly"), the admin list is empty.
const feedbackSupportCache = new WeakMap(); // per-DB, so tests can vary it
async function feedbackSupported(env) {
  if (feedbackSupportCache.has(env.DB)) return feedbackSupportCache.get(env.DB);
  let supported;
  try {
    await env.DB.prepare("SELECT id FROM feedback LIMIT 1").first();
    supported = true;
  } catch {
    supported = false;
  }
  // Only cache the positive: once the migration lands, a live isolate
  // must notice without waiting to be recycled.
  if (supported) feedbackSupportCache.set(env.DB, true);
  return supported;
}

function feedbackUnavailable() {
  return err(503, "feedback_unavailable", {
    message: "Feedback is being set up — please try again shortly.",
  });
}

async function handlePostFeedback(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return err(400, "invalid_json");
  }
  const v = validateFeedback(body);
  if (!v.ok) return err(400, v.error);
  if (!(await feedbackSupported(env))) return feedbackUnavailable();
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const countRow = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM feedback WHERE user_id = ? AND created_at > ?",
  )
    .bind(user.id, dayAgo)
    .first();
  if (feedbackRateLimited(countRow?.n)) {
    return err(429, "too_many_requests", { retry_after_seconds: 86400 });
  }
  const id = randomId();
  await env.DB.prepare(
    "INSERT INTO feedback (id, user_id, email, category, message, status, created_at) VALUES (?, ?, ?, ?, ?, 'new', ?)",
  )
    .bind(id, user.id, user.email, v.category, v.message, nowIso())
    .run();
  return json({ ok: true, id });
}

async function handleAdminFeedback(_request, env, user) {
  if (!isAdminEmail(env, user.email)) return err(403, "forbidden");
  if (!(await feedbackSupported(env))) {
    return json({ ok: true, available: false, new_count: 0, feedback: [] });
  }
  const { results } = await env.DB.prepare(
    "SELECT id, email, category, message, status, created_at FROM feedback ORDER BY created_at DESC LIMIT 200",
  ).all();
  return json({
    ok: true,
    available: true,
    new_count: results.filter((r) => r.status === "new").length,
    feedback: results.map((r) => ({
      id: r.id,
      email: r.email,
      category: r.category,
      message: r.message,
      status: r.status,
      created_at: r.created_at,
    })),
  });
}

async function handleAdminFeedbackStatus(request, env, user, id) {
  if (!isAdminEmail(env, user.email)) return err(403, "forbidden");
  let body;
  try {
    body = await request.json();
  } catch {
    return err(400, "invalid_json");
  }
  if (!isValidFeedbackStatus(body?.status)) return err(400, "invalid_status");
  if (!(await feedbackSupported(env))) return feedbackUnavailable();
  const res = await env.DB.prepare("UPDATE feedback SET status = ? WHERE id = ?")
    .bind(body.status, id)
    .run();
  if (!res.meta?.changes) return err(404, "not_found");
  return json({ ok: true, id, status: body.status });
}

export default {
  async fetch(request, env, _ctx) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      if (!path.startsWith("/api/")) {
        // Static frontend (web/) via Workers Static Assets.
        if (env.ASSETS) return env.ASSETS.fetch(request);
        return new Response("not found", { status: 404 });
      }
      // --- Public auth routes ---
      if (path === "/api/auth/request-link" && request.method === "POST") return handleRequestLink(request, env);
      if (path === "/api/auth/verify" && request.method === "GET") return handleVerify(request, env);
      // --- Authed routes ---
      const user = await authUser(request, env);
      if (path === "/api/auth/logout" && request.method === "POST") return handleLogout(request, env);
      const authErr = requireAuth(user);
      if (authErr) return authErr;
      let response;
      if (path === "/api/auth/me" && request.method === "GET") {
        response = json({ ok: true, email: user.email, is_admin: isAdminEmail(env, user.email) });
      }
      else if (path === "/api/me/plan" && request.method === "GET") response = await handleGetPlan(request, env, user);
      else if (path === "/api/me/plan" && request.method === "POST") response = await handlePostPlan(request, env, user);
      else if (path === "/api/me/plan/active" && request.method === "POST") response = await handlePostActiveSlot(request, env, user);
      else if (path === "/api/me/visits" && request.method === "GET") response = await handleGetVisits(request, env, user);
      else if (path === "/api/me/visits" && request.method === "POST") response = await handlePostVisit(request, env, user);
      else if (path === "/api/me/visits" && request.method === "DELETE") response = await handleDeleteVisit(request, env, user);
      else if (path === "/api/me/sets" && request.method === "GET") response = await handleGetSets(request, env, user);
      else if (path === "/api/me/sets" && request.method === "POST") response = await handlePostSet(request, env, user);
      else if (path === "/api/me/sets" && request.method === "DELETE") response = await handleDeleteSet(request, env, user);
      else if (path === "/api/me/body-weight" && request.method === "GET") response = await handleGetBodyWeight(request, env, user);
      else if (path === "/api/me/body-weight" && request.method === "POST") response = await handlePostBodyWeight(request, env, user);
      else if (path === "/api/me/body-weight" && request.method === "DELETE") response = await handleDeleteBodyWeight(request, env, user);
      else if (path === "/api/me/stats" && request.method === "GET") response = await handleStats(request, env, user);
      else if (path === "/api/admin/stats" && request.method === "GET") response = await handleAdminStats(request, env, user);
      else if (path === "/api/me/feedback" && request.method === "POST") response = await handlePostFeedback(request, env, user);
      else if (path === "/api/admin/feedback" && request.method === "GET") response = await handleAdminFeedback(request, env, user);
      else if (/^\/api\/admin\/feedback\/[^/]+\/status$/.test(path) && request.method === "POST") {
        response = await handleAdminFeedbackStatus(request, env, user, decodeURIComponent(path.split("/")[4]));
      }
      else response = err(404, "not_found");
      return maybeRenewSession(request, env, user, response);
    } catch (e) {
      console.error("worker error", e);
      return err(500, "internal_error");
    }
  },
};
