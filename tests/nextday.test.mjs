import { test } from "node:test";
import assert from "node:assert/strict";
import { initialDayKey } from "../web/js/nextday.js";

const days = [{ key: "d1" }, { key: "d2" }, { key: "d3" }, { key: "d4" }, { key: "d5" }];
const today = "2026-12-18";

test("today already logged: resume today's day", () => {
  assert.equal(initialDayKey(days, today, [{ date: today, day_key: "d2" }]), "d2");
});

test("opens the day after the most recent logged workout", () => {
  assert.equal(initialDayKey(days, today, [{ date: "2026-12-17", day_key: "d1" }]), "d2");
  assert.equal(initialDayKey(days, today, [{ date: "2026-12-16", day_key: "d2" }]), "d3");
});

test("wraps to the first day after the last day", () => {
  assert.equal(initialDayKey(days, today, [{ date: "2026-12-17", day_key: "d5" }]), "d1");
});

test("no history opens the first day", () => {
  assert.equal(initialDayKey(days, today, []), "d1");
  assert.equal(initialDayKey(days, today, null), "d1");
  assert.equal(initialDayKey(days, today, undefined), "d1");
});

test("last day not in the active plan opens the first day", () => {
  assert.equal(initialDayKey(days, today, [{ date: "2026-12-17", day_key: "upper-a" }]), "d1");
  assert.equal(initialDayKey(days, today, [{ date: today, day_key: "upper-a" }]), "d1");
});

test("multiple sets/days: most recent date wins, ties keep newest-first order", () => {
  const rows = [
    { date: "2026-12-17", day_key: "d2" },
    { date: "2026-12-17", day_key: "d1" },
    { date: "2026-12-15", day_key: "d5" },
  ];
  assert.equal(initialDayKey(days, today, rows), "d3");
  // Same rows shuffled: date still decides over array position.
  assert.equal(initialDayKey(days, today, [...rows].reverse().slice(0, 2).concat(rows[2])), "d2");
});

test("activity-only and not-done rows are ignored", () => {
  assert.equal(initialDayKey(days, today, [{ date: "2026-12-17", day_key: "d3", kind: "activity" }]), "d1");
  assert.equal(initialDayKey(days, today, [{ date: "2026-12-17", day_key: "d3", done: 0 }]), "d1");
  const rows = [
    { date: "2026-12-17", day_key: "d3", kind: "activity" },
    { date: "2026-12-16", day_key: "d1", done: 1 },
  ];
  assert.equal(initialDayKey(days, today, rows), "d2");
});

test("future-dated rows are ignored; single-day plan stays on that day", () => {
  assert.equal(initialDayKey(days, today, [{ date: "2026-12-20", day_key: "d4" }]), "d1");
  assert.equal(initialDayKey([{ key: "only" }], today, [{ date: "2026-12-17", day_key: "only" }]), "only");
});
