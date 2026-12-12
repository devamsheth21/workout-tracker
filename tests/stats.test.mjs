// stats.test.mjs — weekly session aggregation for the Progress screen.
import test from "node:test";
import assert from "node:assert/strict";
import { weeklySessions } from "../web/js/stats.js";

// 2026-12-12 is a Saturday; its week starts Monday 2026-12-07.
// 12 weeks back from there starts Monday 2026-09-21.
const TODAY = "2026-12-12";

function visits(entries) {
  return new Map(entries.map(([date, kinds]) => [date, new Set(kinds)]));
}

test("weeklySessions: empty log gives 12 zero weeks ending in the current week", () => {
  const out = weeklySessions(new Map(), TODAY);
  assert.equal(out.length, 12);
  assert.equal(out[0].start, "2026-09-21");
  assert.equal(out[11].start, "2026-12-07");
  assert.ok(out.every((w) => w.gym === 0 && w.activity === 0));
});

test("weeklySessions: counts gym and activity days, both-day counts in both", () => {
  const out = weeklySessions(visits([
    ["2026-12-07", ["gym"]],               // Mon, current week
    ["2026-12-09", ["gym", "activity"]],   // Wed, both
    ["2026-12-12", ["activity"]],          // Sat = today
    ["2026-12-06", ["gym"]],               // Sun, previous week
    ["2026-11-30", ["activity"]],          // Mon, previous week
  ]), TODAY);
  assert.deepEqual(out[11], { start: "2026-12-07", gym: 2, activity: 2 });
  assert.deepEqual(out[10], { start: "2026-11-30", gym: 1, activity: 1 });
  assert.ok(out.slice(0, 10).every((w) => w.gym === 0 && w.activity === 0));
});

test("weeklySessions: Sunday belongs to the week that started the Monday before", () => {
  // Today is Sunday 2026-12-13; current week still starts Mon 2026-12-07,
  // and Monday 2026-12-14 would start a new week.
  const out = weeklySessions(visits([
    ["2026-12-13", ["gym"]],
    ["2026-12-07", ["gym"]],
  ]), "2026-12-13");
  assert.equal(out[11].start, "2026-12-07");
  assert.equal(out[11].gym, 2);
});

test("weeklySessions: future days in the current week never count", () => {
  const out = weeklySessions(visits([
    ["2026-12-13", ["gym"]], // tomorrow (Sunday)
    ["2026-12-20", ["gym"]],
  ]), TODAY);
  assert.ok(out.every((w) => w.gym === 0 && w.activity === 0));
});

test("weeklySessions: days older than the window are excluded", () => {
  const out = weeklySessions(visits([
    ["2026-09-20", ["gym"]], // Sunday just before the first week
    ["2026-09-21", ["gym"]], // first day of the window
  ]), TODAY);
  assert.equal(out[0].gym, 1);
  assert.equal(out.reduce((n, w) => n + w.gym, 0), 1);
});

test("weeklySessions: honours a custom week count", () => {
  const out = weeklySessions(new Map(), TODAY, 4);
  assert.equal(out.length, 4);
  assert.equal(out[0].start, "2026-11-16");
  assert.equal(out[3].start, "2026-12-07");
});
