// slots.test.mjs — day-split slots: pure helpers, per-slot persistence,
// lazy seeding contract, legacy-plan migration, and the pre-migration
// fallback (fake D1 without split_plans / users.active_slot).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/worker.js";
import { createFakeD1 } from "./fakeD1.mjs";
import { SLOTS, isValidSlot, slotForPlanName, normalizeSlot } from "../worker/slots.js";

const BASE = "https://tracker.test";
const read = (f) => JSON.parse(readFileSync(new URL(`../web/${f}`, import.meta.url), "utf8"));
const starter5 = read("starter-plan.json");
const plan3 = read("plan-3day.json");
const plan2 = read("plan-2day.json");

test("slot helpers", () => {
  assert.deepEqual(SLOTS, ["5", "4", "3", "2"]);
  assert.equal(isValidSlot("3"), true);
  assert.equal(isValidSlot("6"), false);
  assert.equal(isValidSlot(null), false);
  assert.equal(slotForPlanName("3-Day Split"), "3");
  assert.equal(slotForPlanName("My Custom Plan"), "5");
  assert.equal(slotForPlanName(null), "5");
  assert.equal(normalizeSlot("2"), "2");
  assert.equal(normalizeSlot("bogus"), "5");
  assert.equal(normalizeSlot(null), "5");
});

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
  try { data = JSON.parse(await res.text()); } catch { /* non-JSON */ }
  return { status: res.status, headers: res.headers, data };
}

async function signIn(env, email) {
  const req = await call(env, "/api/auth/request-link", { method: "POST", body: { email } });
  const token = new URL(req.data.devLink).searchParams.get("token");
  const verify = await call(env, `/api/auth/verify?token=${token}`);
  assert.equal(verify.status, 302);
  return verify.headers.get("set-cookie").split(";")[0];
}

test("slots: each split keeps its own plan; toggle switches active", async () => {
  const e = { DB: createFakeD1(), ENVIRONMENT: "dev" };
  const cookie = await signIn(e, "slots@example.com");

  const empty = await call(e, "/api/me/plan", { cookie });
  assert.equal(empty.data.plan, null);
  assert.equal(empty.data.active_slot, "5");
  assert.equal(empty.data.slots.length, 4);
  assert.ok(empty.data.slots.every((s) => !s.has_plan));

  // Setup choice lands in its slot and becomes active.
  await call(e, "/api/me/plan", { method: "POST", cookie, body: { plan: starter5, slot: "5" } });
  let got = await call(e, "/api/me/plan", { cookie });
  assert.equal(got.data.plan.name, "5-Day Split");
  assert.equal(got.data.active_slot, "5");

  // Untouched slot: active switch returns no plan (client seeds default).
  const sw = await call(e, "/api/me/plan/active", { method: "POST", cookie, body: { slot: "3" } });
  assert.equal(sw.status, 200);
  assert.equal(sw.data.plan, null);
  assert.equal(sw.data.active_slot, "3");

  // Seed + edit the 3-day slot; the 5-day plan must survive untouched.
  const edited3 = JSON.parse(JSON.stringify(plan3));
  edited3.name = "My 3-Day";
  await call(e, "/api/me/plan", { method: "POST", cookie, body: { plan: edited3, slot: "3" } });
  got = await call(e, "/api/me/plan", { cookie });
  assert.equal(got.data.plan.name, "My 3-Day");
  assert.equal(got.data.active_slot, "3");

  const back = await call(e, "/api/me/plan/active", { method: "POST", cookie, body: { slot: "5" } });
  assert.equal(back.data.plan.name, "5-Day Split");

  // Reading a specific slot does not change the active one.
  const peek = await call(e, "/api/me/plan?slot=3", { cookie });
  assert.equal(peek.data.plan.name, "My 3-Day");
  assert.equal(peek.data.active_slot, "5");

  const bad = await call(e, "/api/me/plan/active", { method: "POST", cookie, body: { slot: "9" } });
  assert.equal(bad.status, 400);
});

test("slots: legacy plan lazily migrates into its slot", async () => {
  const e = { DB: createFakeD1(), ENVIRONMENT: "dev" };
  const cookie = await signIn(e, "legacy-plan@example.com");
  // Simulate a pre-slots save: POST without slot still works (active slot).
  await call(e, "/api/me/plan", { method: "POST", cookie, body: { plan: plan2 } });
  const got = await call(e, "/api/me/plan", { cookie });
  assert.equal(got.data.plan.name, "2-Day Split");
  assert.equal(got.data.slots.find((s) => s.slot === "2").has_plan, true);
});

test("slots: pre-migration fallback keeps single-plan behavior", async () => {
  const e = { DB: createFakeD1({ legacy: true }), ENVIRONMENT: "dev" };
  const cookie = await signIn(e, "premigration@example.com");

  const save = await call(e, "/api/me/plan", { method: "POST", cookie, body: { plan: starter5, slot: "5" } });
  assert.equal(save.status, 200, JSON.stringify(save.data));
  let got = await call(e, "/api/me/plan", { cookie });
  assert.equal(got.data.plan.name, "5-Day Split");
  assert.equal(got.data.active_slot, "5");

  // Toggling pre-migration: no crash, untouched slot reports no plan so the
  // client seeds + saves through the legacy path.
  const sw = await call(e, "/api/me/plan/active", { method: "POST", cookie, body: { slot: "3" } });
  assert.equal(sw.status, 200);
  assert.equal(sw.data.plan, null);
  await call(e, "/api/me/plan", { method: "POST", cookie, body: { plan: plan3, slot: "3" } });
  got = await call(e, "/api/me/plan", { cookie });
  assert.equal(got.data.plan.name, "3-Day Split");
  assert.equal(got.data.active_slot, "3");
});
