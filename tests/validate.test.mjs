// validate.test.mjs — server and client validators must agree on every case
// (same verdict, same error paths). The server is the source of truth; the
// client mirror exists only for inline feedback while editing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validatePlan as serverValidate } from "../worker/validatePlan.js";
import { validatePlanClient as clientValidate } from "../web/js/validate.js";

const starter = JSON.parse(readFileSync(new URL("../web/starter-plan.json", import.meta.url), "utf8"));

function mutate(fn) {
  const p = JSON.parse(JSON.stringify(starter));
  fn(p);
  return p;
}

const cases = [
  ["valid starter plan", starter, true],
  ["reps_max < reps_min", mutate((p) => { p.days[0].exercises[0].reps_max = 5; }), false],
  ["unknown field on exercise", mutate((p) => { p.days[0].exercises[1].surprise = 1; }), false],
  ["unknown field on plan", mutate((p) => { p.extra = 1; }), false],
  ["sets = 0", mutate((p) => { p.days[0].exercises[0].sets = 0; }), false],
  ["sets = 11", mutate((p) => { p.days[0].exercises[0].sets = 11; }), false],
  ["reps and duration both set", mutate((p) => { p.days[0].exercises[2].duration_seconds = 45; }), false],
  ["neither reps nor duration", mutate((p) => { p.days[0].exercises[0].reps_min = null; p.days[0].exercises[0].reps_max = null; }), false],
  ["bad mode", mutate((p) => { p.days[0].exercises[0].mode = "kg"; }), false],
  ["bad demo_url (http)", mutate((p) => { p.days[0].exercises[0].demo_url = "http://example.com/x.mp4"; }), false],
  ["bad demo_url (not youtube/media)", mutate((p) => { p.days[0].exercises[0].demo_url = "https://example.com/page"; }), false],
  ["0 days", mutate((p) => { p.days = []; }), false],
  ["8 days", mutate((p) => { p.days.push(...Array.from({ length: 3 }, (_, i) => ({ ...p.days[0], key: `dx${i}` }))); }), false],
  ["duplicate day key", mutate((p) => { p.days[1].key = "d1"; }), false],
  ["duplicate exercise name in a day", mutate((p) => { p.days[0].exercises[1].name = p.days[0].exercises[0].name; }), false],
  ["empty plan name", mutate((p) => { p.name = ""; }), false],
  ["plan name too long", mutate((p) => { p.name = "x".repeat(81); }), false],
  ["rest = -1", mutate((p) => { p.days[0].exercises[0].rest_seconds = -1; }), false],
  ["rest = 601", mutate((p) => { p.days[0].exercises[0].rest_seconds = 601; }), false],
  ["version = 2", mutate((p) => { p.version = 2; }), false],
  ["day key not a slug", mutate((p) => { p.days[0].key = "Day 1"; }), false],
  ["reps_min = 0", mutate((p) => { p.days[0].exercises[0].reps_min = 0; }), false],
  ["reps_max = 31", mutate((p) => { p.days[0].exercises[0].reps_max = 31; }), false],
  ["duration = 5 (too short)", mutate((p) => { p.days[0].exercises[6].duration_seconds = 5; }), false],
  ["0 exercises in a day", mutate((p) => { p.days[0].exercises = []; }), false],
  ["11 exercises in a day", mutate((p) => { const ex = p.days[0].exercises[0]; for (let i = 0; i < 5; i++) p.days[0].exercises.push({ ...ex, name: `Extra ${i}` }); }), false],
  ["beginner hint ok", mutate((p) => { p.days[0].exercises[0].beginner = "Start light: 45–90 lb total"; }), true],
  ["beginner hint null ok", mutate((p) => { p.days[0].exercises[0].beginner = null; }), true],
  ["beginner hint too long", mutate((p) => { p.days[0].exercises[0].beginner = "x".repeat(121); }), false],
  ["beginner hint not a string", mutate((p) => { p.days[0].exercises[0].beginner = 42; }), false],
  ["alt ok", mutate((p) => { p.days[0].exercises[1].alt = { label: "Smith machine version", demo_url: "https://www.youtube.com/watch?v=VXaBbUYMfIs" }; }), true],
  ["alt null ok", mutate((p) => { p.days[0].exercises[1].alt = null; }), true],
  ["alt missing label", mutate((p) => { p.days[0].exercises[1].alt = { demo_url: "https://www.youtube.com/watch?v=VXaBbUYMfIs" }; }), false],
  ["alt missing demo_url", mutate((p) => { p.days[0].exercises[1].alt = { label: "Smith machine version" }; }), false],
  ["alt bad demo_url", mutate((p) => { p.days[0].exercises[1].alt = { label: "Smith", demo_url: "https://example.com/page" }; }), false],
  ["alt unknown field", mutate((p) => { p.days[0].exercises[1].alt = { label: "Smith", demo_url: "https://youtu.be/VXaBbUYMfIs", sets: 3 }; }), false],
  ["alt not an object", mutate((p) => { p.days[0].exercises[1].alt = "smith"; }), false],
  ["steps + avoid ok", mutate((p) => { p.days[0].exercises[0].steps = ["Lie flat", "Press up"]; p.days[0].exercises[0].avoid = "Bouncing the bar"; }), true],
  ["steps + avoid null ok", mutate((p) => { p.days[0].exercises[0].steps = null; p.days[0].exercises[0].avoid = null; }), true],
  ["steps absent ok (old saved plans)", mutate((p) => { delete p.days[0].exercises[0].steps; delete p.days[0].exercises[0].avoid; }), true],
  ["steps not an array", mutate((p) => { p.days[0].exercises[0].steps = "Lie flat"; }), false],
  ["steps empty array", mutate((p) => { p.days[0].exercises[0].steps = []; }), false],
  ["steps too many", mutate((p) => { p.days[0].exercises[0].steps = Array(7).fill("step"); }), false],
  ["step too long", mutate((p) => { p.days[0].exercises[0].steps = ["x".repeat(201)]; }), false],
  ["step not a string", mutate((p) => { p.days[0].exercises[0].steps = [42]; }), false],
  ["step empty string", mutate((p) => { p.days[0].exercises[0].steps = [""]; }), false],
  ["avoid too long", mutate((p) => { p.days[0].exercises[0].avoid = "x".repeat(241); }), false],
  ["avoid not a string", mutate((p) => { p.days[0].exercises[0].avoid = 42; }), false],
  ["avoid empty string", mutate((p) => { p.days[0].exercises[0].avoid = ""; }), false],
];

for (const [name, plan, expectOk] of cases) {
  test(`validate: ${name}`, () => {
    const s = serverValidate(plan);
    const c = clientValidate(plan);
    assert.equal(s.ok, expectOk, `server: ${JSON.stringify(s.errors)}`);
    assert.equal(c.ok, expectOk, `client: ${JSON.stringify(c.errors)}`);
    if (!expectOk) {
      const sp = s.errors.map((e) => e.path).sort();
      const cp = c.errors.map((e) => e.path).sort();
      assert.deepEqual(cp, sp, `error paths must match\nserver: ${sp}\nclient: ${cp}`);
    }
  });
}

test("validate: non-object plan", () => {
  assert.equal(serverValidate(null).ok, false);
  assert.equal(clientValidate("nope").ok, false);
});

test("validate: all starter templates are valid plans", () => {
  for (const f of ["starter-plan.json", "plan-4day.json", "plan-3day.json", "plan-2day.json"]) {
    const plan = JSON.parse(readFileSync(new URL(`../web/${f}`, import.meta.url), "utf8"));
    const s = serverValidate(plan);
    const c = clientValidate(plan);
    assert.equal(s.ok, true, `${f} server: ${JSON.stringify(s.errors)}`);
    assert.equal(c.ok, true, `${f} client: ${JSON.stringify(c.errors)}`);
  }
});
