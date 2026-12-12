// admin.test.mjs — admin stats: allowlist gating, pure aggregation
// helpers, and the /api/admin/stats payload against the fake D1.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/worker.js";
import { createFakeD1 } from "./fakeD1.mjs";
import { adminEmails, isAdminEmail, dayStr, fillDaySeries, funnelSteps } from "../worker/adminStats.js";

const BASE = "https://tracker.test";
const TODAY = new Date().toISOString().slice(0, 10);
const starter = JSON.parse(readFileSync(new URL("../web/starter-plan.json", import.meta.url), "utf8"));

function env(extra = {}) {
  return { DB: createFakeD1(), ENVIRONMENT: "dev", ...extra };
}

async function call(env, path, { method = "GET", body = null, cookie = null } = {}) {
  const headers = {};
  if (body !== null) headers["Content-Type"] = "application/json";
  if (cookie) headers["Cookie"] = cookie;
  const res = await worker.fetch(
    new Request(BASE + path, { method, headers, body: body === null ? null : JSON.stringify(body) }),
    env,
    {},
  );
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function signIn(env, email) {
  const req = await call(env, "/api/auth/request-link", { method: "POST", body: { email } });
  const token = new URL(req.data.devLink).searchParams.get("token");
  const verify = await worker.fetch(new Request(`${BASE}/api/auth/verify?token=${token}`), env, {});
  assert.equal(verify.status, 302);
  return verify.headers.get("set-cookie").split(";")[0];
}

test("allowlist: unset fails closed, env list parsed case/space tolerant", () => {
  assert.deepEqual(adminEmails({}), [], "no secret set = no admins");
  assert.deepEqual(adminEmails({ ADMIN_EMAILS: "  " }), []);
  assert.deepEqual(adminEmails({ ADMIN_EMAILS: " A@x.com ,b@y.com " }), ["a@x.com", "b@y.com"]);
  assert.equal(isAdminEmail({}, "owner@example.com"), false, "fail closed when unset");
  assert.equal(isAdminEmail({ ADMIN_EMAILS: "Owner@Example.com" }, "owner@example.com"), true);
  assert.equal(isAdminEmail({ ADMIN_EMAILS: "boss@example.com" }, "owner@example.com"), false);
  assert.equal(isAdminEmail({}, null), false);
});

test("fillDaySeries: dense 14 days, zeros filled, out-of-window ignored", () => {
  const rows = [
    { date: "2026-12-12", n: 3 },
    { date: "2026-12-10", n: 1 },
    { date: "2026-11-01", n: 99 },
  ];
  const s = fillDaySeries(rows, "2026-12-12", 14, ["n"]);
  assert.equal(s.length, 14);
  assert.equal(s[0].date, "2026-11-29");
  assert.equal(s[0].n, 0);
  assert.equal(s.at(-1).date, "2026-12-12");
  assert.equal(s.at(-1).n, 3);
  assert.equal(s.find((d) => d.date === "2026-12-10").n, 1);
  assert.equal(s.reduce((a, d) => a + d.n, 0), 4, "out-of-window row excluded");
  const multi = fillDaySeries([{ date: "2026-12-12", gym: 2 }], "2026-12-12", 3, ["gym", "activity", "users"]);
  assert.deepEqual(multi.at(-1), { date: "2026-12-12", gym: 2, activity: 0, users: 0 });
});

test("funnelSteps: percents of signups, zero-safe", () => {
  const steps = funnelSteps({ signed_up: 4, has_plan: 3, logged_visit: 2, logged_set: 1 });
  assert.deepEqual(steps.map((s) => s.pct), [100, 75, 50, 25]);
  assert.deepEqual(steps.map((s) => s.key), ["signed_up", "has_plan", "logged_visit", "logged_set"]);
  assert.deepEqual(funnelSteps({}).map((s) => s.pct), [0, 0, 0, 0]);
});

test("dayStr: UTC offsets", () => {
  const from = new Date("2026-12-12T13:00:00Z");
  assert.equal(dayStr(0, from), "2026-12-12");
  assert.equal(dayStr(-13, from), "2026-11-29");
  assert.equal(dayStr(-27, from), "2026-11-15");
});

test("gating: logged-out 401, non-admin 403 with no data, admin 200; me.is_admin", async () => {
  const e = env({ ADMIN_EMAILS: "owner@example.com" });
  const anon = await call(e, "/api/admin/stats");
  assert.equal(anon.status, 401);

  const friend = await signIn(e, "friend@example.com");
  const denied = await call(e, "/api/admin/stats", { cookie: friend });
  assert.equal(denied.status, 403);
  assert.equal(denied.data.totals, undefined, "no stats leak to non-admins");
  const friendMe = await call(e, "/api/auth/me", { cookie: friend });
  assert.equal(friendMe.data.is_admin, false);

  const owner = await signIn(e, "owner@example.com");
  const ok = await call(e, "/api/admin/stats", { cookie: owner });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.ok, true);
  const ownerMe = await call(e, "/api/auth/me", { cookie: owner });
  assert.equal(ownerMe.data.is_admin, true);
});

test("gating: allowlist comes only from ADMIN_EMAILS; unset fails closed", async () => {
  const e = env({ ADMIN_EMAILS: "boss@example.com" });
  const owner = await signIn(e, "owner@example.com");
  assert.equal((await call(e, "/api/admin/stats", { cookie: owner })).status, 403);
  const boss = await signIn(e, "boss@example.com");
  assert.equal((await call(e, "/api/admin/stats", { cookie: boss })).status, 200);

  const noSecret = env(); // ADMIN_EMAILS unset: nobody is admin
  const anyone = await signIn(noSecret, "owner@example.com");
  assert.equal((await call(noSecret, "/api/admin/stats", { cookie: anyone })).status, 403);
  assert.equal((await call(noSecret, "/api/auth/me", { cookie: anyone })).data.is_admin, false);
});

test("payload: totals, DAU/WAU/MAU, series, funnel, split, recent users", async () => {
  const e = env({ ADMIN_EMAILS: "owner@example.com" });
  const owner = await signIn(e, "owner@example.com");
  const friend = await signIn(e, "friend@example.com");
  await signIn(e, "lurker@example.com"); // signed up, nothing else

  await call(e, "/api/me/plan", { method: "POST", cookie: owner, body: { plan: starter } });
  await call(e, "/api/me/plan", { method: "POST", cookie: friend, body: { plan: starter } });
  // Owner: gym visit + set today. Friend: activity today, set only 3 days ago
  // (sets-only day still counts as active).
  await call(e, "/api/me/visits", { method: "POST", cookie: owner, body: { date: TODAY, kind: "gym" } });
  await call(e, "/api/me/sets", {
    method: "POST", cookie: owner,
    body: { date: TODAY, day_key: "d1", exercise: "Bench", set_no: 1, weight: 100, reps: 8, done: 1 },
  });
  await call(e, "/api/me/visits", { method: "POST", cookie: friend, body: { date: TODAY, kind: "activity" } });
  const threeAgo = dayStr(-3);
  await call(e, "/api/me/sets", {
    method: "POST", cookie: friend,
    body: { date: threeAgo, day_key: "d1", exercise: "Squat", set_no: 1, weight: 135, reps: 5, done: 1 },
  });

  const { status, data } = await call(e, "/api/admin/stats", { cookie: owner });
  assert.equal(status, 200, JSON.stringify(data));
  assert.equal(data.today, TODAY);
  assert.deepEqual(data.totals, { users: 3, plans: 2, visits: 2, sets: 2, active_sessions: 3 });
  assert.deepEqual(data.new_users, { today: 3, last7: 3 });
  assert.deepEqual(data.active, { dau: 2, wau: 2, mau: 2 });

  assert.equal(data.signups_14d.length, 14);
  assert.equal(data.signups_14d.at(-1).date, TODAY);
  assert.equal(data.signups_14d.at(-1).n, 3);
  assert.equal(data.signups_14d.reduce((a, d) => a + d.n, 0), 3);

  assert.equal(data.activity_14d.length, 14);
  assert.deepEqual(data.activity_14d.at(-1), { date: TODAY, gym: 1, activity: 1, users: 2 });
  const friendSetDay = data.activity_14d.find((d) => d.date === threeAgo);
  assert.deepEqual(friendSetDay, { date: threeAgo, gym: 0, activity: 0, users: 1 },
    "sets-only day counts toward unique users");

  assert.deepEqual(
    data.funnel.map((s) => [s.key, s.n, s.pct]),
    [["signed_up", 3, 100], ["has_plan", 2, 67], ["logged_visit", 2, 67], ["logged_set", 2, 67]],
  );
  assert.deepEqual(data.plan_split, [{ name: "5-Day Split", n: 2 }]);

  assert.equal(data.recent_users.length, 3);
  const byEmail = Object.fromEntries(data.recent_users.map((u) => [u.email, u]));
  assert.equal(byEmail["owner@example.com"].plan_name, "5-Day Split");
  assert.equal(byEmail["owner@example.com"].last_active, TODAY);
  assert.equal(byEmail["friend@example.com"].last_active, TODAY);
  assert.equal(byEmail["lurker@example.com"].plan_name, null);
  assert.equal(byEmail["lurker@example.com"].last_active, null);
});
