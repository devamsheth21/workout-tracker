// api.test.mjs — end-to-end Worker test against the fake D1.
// Covers: magic-link flow (request -> verify -> session), plan save +
// validation + isolation between two users, visits (idempotent + undo),
// sets (upsert + retract), stats/streak, rate limiting, bad tokens.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/worker.js";
import { createFakeD1 } from "./fakeD1.mjs";

const BASE = "https://tracker.test";
const TODAY = new Date().toISOString().slice(0, 10);
const starter = JSON.parse(readFileSync(new URL("../web/starter-plan.json", import.meta.url), "utf8"));

function env() {
  return { DB: createFakeD1(), ENVIRONMENT: "dev" };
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
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, headers: res.headers, data };
}

async function signIn(env, email) {
  const req = await call(env, "/api/auth/request-link", { method: "POST", body: { email } });
  assert.equal(req.status, 200, `request-link for ${email}: ${JSON.stringify(req.data)}`);
  assert.ok(req.data.devLink, "dev mode returns the magic link");
  const token = new URL(req.data.devLink).searchParams.get("token");
  const verify = await call(env, `/api/auth/verify?token=${token}`);
  assert.equal(verify.status, 302, `verify for ${email}`);
  const setCookie = verify.headers.get("set-cookie");
  assert.ok(setCookie && setCookie.startsWith("session="), "verify sets a session cookie");
  const cookie = setCookie.split(";")[0];
  const me = await call(env, "/api/auth/me", { cookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.email, email);
  return cookie;
}

test("magic link: request, verify, session, logout, reuse rejected", async () => {
  const e = env();
  const cookie = await signIn(e, "alice@example.com");
  const again = await call(e, "/api/auth/me", { cookie });
  assert.equal(again.status, 200);
  const out = await call(e, "/api/auth/logout", { method: "POST", cookie });
  assert.equal(out.status, 200);
  const after = await call(e, "/api/auth/me", { cookie });
  assert.equal(after.status, 401);
});

test("magic link: bad token and reused token are rejected", async () => {
  const e = env();
  const bad = await call(e, "/api/auth/verify?token=nope");
  assert.equal(bad.status, 400);
  const req = await call(e, "/api/auth/request-link", { method: "POST", body: { email: "carol@example.com" } });
  const token = new URL(req.data.devLink).searchParams.get("token");
  const first = await call(e, `/api/auth/verify?token=${token}`);
  assert.equal(first.status, 302);
  const second = await call(e, `/api/auth/verify?token=${token}`);
  assert.equal(second.status, 400, "single-use token cannot be reused");
});

test("rate limit: 6th magic-link request in an hour is 429", async () => {
  const e = env();
  for (let i = 0; i < 5; i++) {
    const r = await call(e, "/api/auth/request-link", { method: "POST", body: { email: "dave@example.com" } });
    assert.equal(r.status, 200);
  }
  const r = await call(e, "/api/auth/request-link", { method: "POST", body: { email: "dave@example.com" } });
  assert.equal(r.status, 429);
});

test("unauthenticated API calls are 401", async () => {
  const e = env();
  for (const p of ["/api/me/plan", "/api/me/visits", "/api/me/sets", "/api/me/stats", "/api/me/body-weight"]) {
    const r = await call(e, p);
    assert.equal(r.status, 401, p);
  }
});

test("plan: save starter, invalid plan rejected and old plan kept", async () => {
  const e = env();
  const cookie = await signIn(e, "alice@example.com");
  const empty = await call(e, "/api/me/plan", { cookie });
  assert.equal(empty.data.plan, null);
  const save = await call(e, "/api/me/plan", { method: "POST", cookie, body: { plan: starter } });
  assert.equal(save.status, 200, JSON.stringify(save.data));
  const got = await call(e, "/api/me/plan", { cookie });
  assert.equal(got.data.plan.name, "5-Day Split");
  assert.equal(got.data.plan.days.length, 5);
  const bad = JSON.parse(JSON.stringify(starter));
  bad.days[0].exercises[0].reps_max = 5; // < reps_min 8
  const badSave = await call(e, "/api/me/plan", { method: "POST", cookie, body: { plan: bad } });
  assert.equal(badSave.status, 400);
  assert.ok(badSave.data.errors.some((x) => x.path === "days[0].exercises[0].reps_max"));
  const kept = await call(e, "/api/me/plan", { cookie });
  assert.equal(kept.data.plan.days[0].exercises[0].reps_max, 10, "old plan untouched after rejected save");
  const dry = await call(e, "/api/me/plan", { method: "POST", cookie, body: { plan: bad, dry_run: true } });
  assert.equal(dry.status, 400, "dry_run validates without saving");
  const dryOk = await call(e, "/api/me/plan", { method: "POST", cookie, body: { plan: starter, dry_run: true } });
  assert.equal(dryOk.status, 200);
  assert.equal(dryOk.data.valid, true);
});

test("visits: idempotent log + undo; sets: upsert + retract; stats", async () => {
  const e = env();
  const cookie = await signIn(e, "alice@example.com");
  await call(e, "/api/me/plan", { method: "POST", cookie, body: { plan: starter } });
  const v1 = await call(e, "/api/me/visits", { method: "POST", cookie, body: { date: TODAY } });
  assert.equal(v1.status, 200);
  const v2 = await call(e, "/api/me/visits", { method: "POST", cookie, body: { date: TODAY } });
  assert.equal(v2.status, 200);
  const list = await call(e, "/api/me/visits", { cookie });
  assert.deepEqual(list.data.visits, [{ date: TODAY, kind: "gym" }], "one visit row despite two opens");
  const setBody = { date: TODAY, day_key: "d1", exercise: "Bench Press (rig bar + bench)", set_no: 1, weight: 40, reps: 10, done: 1 };
  const s1 = await call(e, "/api/me/sets", { method: "POST", cookie, body: setBody });
  assert.equal(s1.status, 200);
  const s2 = await call(e, "/api/me/sets", { method: "POST", cookie, body: { ...setBody, weight: 42.5 } });
  assert.equal(s2.status, 200, "same set_no upserts");
  const got = await call(e, `/api/me/sets?date=${TODAY}`, { cookie });
  assert.equal(got.data.sets.length, 1);
  assert.equal(got.data.sets[0].weight, 42.5);
  const stats = await call(e, "/api/me/stats", { cookie });
  assert.equal(stats.data.streak, 1);
  assert.equal(stats.data.total_visits, 1);
  assert.equal(stats.data.prs["Bench Press (rig bar + bench)"].weight, 42.5);
  assert.deepEqual(stats.data.recent_done_days, [{ date: TODAY, day_key: "d1" }], "latest done-set day for next-day opening");
  const del = await call(e, "/api/me/sets", {
    method: "DELETE",
    cookie,
    body: { date: TODAY, day_key: "d1", exercise: "Bench Press (rig bar + bench)", set_no: 1 },
  });
  assert.equal(del.status, 200);
  const gone = await call(e, `/api/me/sets?date=${TODAY}`, { cookie });
  assert.equal(gone.data.sets.length, 0);
  const undo = await call(e, `/api/me/visits?date=${TODAY}`, { method: "DELETE", cookie });
  assert.equal(undo.status, 200);
  const list2 = await call(e, "/api/me/visits", { cookie });
  assert.deepEqual(list2.data.visits, []);
});

test("isolation: user B cannot see user A's plan, visits, or sets", async () => {
  const e = env();
  const alice = await signIn(e, "alice@example.com");
  await call(e, "/api/me/plan", { method: "POST", cookie: alice, body: { plan: starter } });
  await call(e, "/api/me/visits", { method: "POST", cookie: alice, body: { date: TODAY } });
  const bob = await signIn(e, "bob@example.com");
  const bobPlan = await call(e, "/api/me/plan", { cookie: bob });
  assert.equal(bobPlan.data.plan, null, "bob has no plan");
  const bobVisits = await call(e, "/api/me/visits", { cookie: bob });
  assert.deepEqual(bobVisits.data.visits, [], "bob sees no visits");
  const bobSets = await call(e, `/api/me/sets?date=${TODAY}`, { cookie: bob });
  assert.deepEqual(bobSets.data.sets, [], "bob sees no sets");
  const bobStats = await call(e, "/api/me/stats", { cookie: bob });
  assert.equal(bobStats.data.total_visits, 0);
  const aliceStill = await call(e, "/api/me/plan", { cookie: alice });
  assert.equal(aliceStill.data.plan.name, "5-Day Split");
});

test("sliding session: activity renews expiry past half-life", async () => {
  const e = env();
  const cookie = await signIn(e, "slider@example.com");
  const rows = [...e.DB._sessions.values()];
  assert.equal(rows.length, 1);
  const day = 24 * 60 * 60 * 1000;
  // Fresh session (90 days left): no renewal cookie on ordinary requests.
  const fresh = await call(e, "/api/auth/me", { cookie });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.headers.get("set-cookie"), null);
  // Age the session to 10 days remaining: next request renews it.
  rows[0].expires_at = new Date(Date.now() + 10 * day).toISOString();
  const renewed = await call(e, "/api/auth/me", { cookie });
  assert.equal(renewed.status, 200);
  const setCookie = renewed.headers.get("set-cookie");
  assert.ok(setCookie && setCookie.includes("Max-Age=7776000"), `renewal cookie: ${setCookie}`);
  const remainingDays = (Date.parse(rows[0].expires_at) - Date.now()) / day;
  assert.ok(remainingDays > 89, `expiry pushed out: ${remainingDays} days`);
});

test("visits: gym and activity kinds coexist; kind validation; streak spans kinds", async () => {
  const e = env();
  const cookie = await signIn(e, "active@example.com");
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const g = await call(e, "/api/me/visits", { method: "POST", cookie, body: { date: TODAY } });
  assert.equal(g.data.kind, "gym", "kind defaults to gym");
  const a = await call(e, "/api/me/visits", { method: "POST", cookie, body: { date: TODAY, kind: "activity" } });
  assert.equal(a.status, 200);
  await call(e, "/api/me/visits", { method: "POST", cookie, body: { date: yesterday, kind: "activity" } });
  const list = await call(e, "/api/me/visits", { cookie });
  assert.equal(list.data.visits.length, 3, "gym + activity same day coexist");
  const bad = await call(e, "/api/me/visits", { method: "POST", cookie, body: { date: TODAY, kind: "nap" } });
  assert.equal(bad.status, 400);
  const stats = await call(e, "/api/me/stats", { cookie });
  assert.equal(stats.data.streak, 2, "activity day keeps the streak alive");
  assert.equal(stats.data.total_visits, 1, "total_visits counts gym days only");
  assert.equal(stats.data.total_activity_days, 2);
  const delAct = await call(e, `/api/me/visits?date=${TODAY}&kind=activity`, { method: "DELETE", cookie });
  assert.equal(delAct.data.deleted, 1);
  const list2 = await call(e, "/api/me/visits", { cookie });
  assert.equal(list2.data.visits.length, 2, "deleting activity leaves the gym visit");
  const badDel = await call(e, `/api/me/visits?date=${TODAY}&kind=nap`, { method: "DELETE", cookie });
  assert.equal(badDel.status, 400);
});

test("body weight: log, replace same day, list, delete, validation, isolation", async () => {
  const e = env();
  const cookie = await signIn(e, "scale@example.com");
  const empty = await call(e, "/api/me/body-weight", { cookie });
  assert.deepEqual(empty.data.entries, []);
  const p1 = await call(e, "/api/me/body-weight", { method: "POST", cookie, body: { date: TODAY, weight_lb: 183.5 } });
  assert.equal(p1.status, 200);
  await call(e, "/api/me/body-weight", { method: "POST", cookie, body: { date: TODAY, weight_lb: 182 } });
  const list = await call(e, "/api/me/body-weight", { cookie });
  assert.deepEqual(list.data.entries, [{ date: TODAY, weight_lb: 182 }], "same-day log replaces");
  for (const w of [0, -5, 2000, "heavy", null]) {
    const bad = await call(e, "/api/me/body-weight", { method: "POST", cookie, body: { date: TODAY, weight_lb: w } });
    assert.equal(bad.status, 400, `weight ${w} rejected`);
  }
  const bob = await signIn(e, "bob@example.com");
  const bobList = await call(e, "/api/me/body-weight", { cookie: bob });
  assert.deepEqual(bobList.data.entries, [], "user B cannot see user A body weight");
  const del = await call(e, `/api/me/body-weight?date=${TODAY}`, { method: "DELETE", cookie });
  assert.equal(del.data.deleted, 1);
  const after = await call(e, "/api/me/body-weight", { cookie });
  assert.deepEqual(after.data.entries, []);
});
