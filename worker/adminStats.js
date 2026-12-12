// adminStats.js — pure helpers for the admin stats endpoint.
// No DB, no DOM: unit-tested in tests/admin.test.mjs. worker.js runs the
// SQL aggregates and shapes the payload with these.

// Admin allowlist from env.ADMIN_EMAILS (comma-separated), set as a
// Worker secret outside the repo — this repo is public, so no email
// addresses live in code or config. Unset/blank = no admins (fail
// closed: is_admin false for everyone, stats endpoint 403s).
export function adminEmails(env) {
  const raw = typeof env?.ADMIN_EMAILS === "string" ? env.ADMIN_EMAILS : "";
  return raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}

export function isAdminEmail(env, email) {
  return typeof email === "string" && adminEmails(env).includes(email.trim().toLowerCase());
}

// YYYY-MM-DD in UTC, offset by whole days from `from` (default: now).
// Admin metrics use UTC days: users.created_at is UTC, and visit/set
// dates are user-local, so "today" can be off by a few hours at the
// edges — fine for a trend view.
export function dayStr(offsetDays = 0, from = new Date()) {
  const d = new Date(from.getTime() + offsetDays * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

// Expand sparse per-day rows ([{date, ...fields}]) into a dense series of
// the last `days` days ending at endDateStr, oldest -> newest. Missing
// days get 0 for every field in `fields`; rows outside the window are
// ignored.
export function fillDaySeries(rows, endDateStr, days, fields) {
  const byDate = new Map((rows || []).map((r) => [r.date, r]));
  const end = new Date(endDateStr + "T12:00:00Z");
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = dayStr(-i, end);
    const row = byDate.get(date) || {};
    const entry = { date };
    for (const f of fields) entry[f] = row[f] ?? 0;
    out.push(entry);
  }
  return out;
}

// Activation funnel steps with % of signups (0 when nobody signed up).
export function funnelSteps(counts) {
  const base = counts.signed_up || 0;
  const pct = (n) => (base ? Math.round((n / base) * 100) : 0);
  return [
    { key: "signed_up", label: "Signed up", n: counts.signed_up || 0, pct: pct(counts.signed_up || 0) },
    { key: "has_plan", label: "Picked a plan", n: counts.has_plan || 0, pct: pct(counts.has_plan || 0) },
    { key: "logged_visit", label: "Logged a visit", n: counts.logged_visit || 0, pct: pct(counts.logged_visit || 0) },
    { key: "logged_set", label: "Logged a set", n: counts.logged_set || 0, pct: pct(counts.logged_set || 0) },
  ];
}
