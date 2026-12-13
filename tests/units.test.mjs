import { test } from "node:test";
import assert from "node:assert/strict";
import { beginnerHintForUnit } from "../web/js/units.js";

test("lb: drops the kg parenthetical, keeps qualifier and suffix", () => {
  assert.equal(
    beginnerHintForUnit("Start light: 45–90 lb total (20–40 kg) · start with the empty bar", "lb"),
    "Start light: 45–90 lb total · start with the empty bar",
  );
  assert.equal(
    beginnerHintForUnit("Start light: 20–30 lb each hand (10–14 kg)", "lb"),
    "Start light: 20–30 lb each hand",
  );
  assert.equal(
    beginnerHintForUnit("Start light: 20–35 lb stack (10–16 kg)", "lb"),
    "Start light: 20–35 lb stack",
  );
});

test("kg: promotes the kg range, keeps qualifier and suffix", () => {
  assert.equal(
    beginnerHintForUnit("Start light: 45–90 lb total (20–40 kg) · start with the empty bar", "kg"),
    "Start light: 20–40 kg total · start with the empty bar",
  );
  assert.equal(
    beginnerHintForUnit("Start light: 20–30 lb each hand (10–14 kg)", "kg"),
    "Start light: 10–14 kg each hand",
  );
  assert.equal(
    beginnerHintForUnit("Start light: 15–20 lb each hand (7.5–10 kg)", "kg"),
    "Start light: 7.5–10 kg each hand",
  );
  assert.equal(
    beginnerHintForUnit("Start light: 15–20 lb each hand (6–10 kg) · bodyweight first, then light dumbbells", "kg"),
    "Start light: 6–10 kg each hand · bodyweight first, then light dumbbells",
  );
});

test("no qualifier and single values still transform", () => {
  assert.equal(beginnerHintForUnit("Start light: 45 lb (20 kg)", "lb"), "Start light: 45 lb");
  assert.equal(beginnerHintForUnit("Start light: 45 lb (20 kg)", "kg"), "Start light: 20 kg");
});

test("hints without the dual-unit pattern render unchanged", () => {
  for (const unit of ["lb", "kg"]) {
    assert.equal(beginnerHintForUnit("Start light: bodyweight", unit), "Start light: bodyweight");
    assert.equal(
      beginnerHintForUnit("Start light: bodyweight · add a light plate once it's easy", unit),
      "Start light: bodyweight · add a light plate once it's easy",
    );
    assert.equal(beginnerHintForUnit("Start light: 20–30 lb each hand", unit), "Start light: 20–30 lb each hand");
    assert.equal(beginnerHintForUnit("Grab the 10 kg plate", unit), "Grab the 10 kg plate");
    // Parenthetical that isn't a unit conversion: leave it alone.
    assert.equal(
      beginnerHintForUnit("Use 20 lb then rest (5 kg plate nearby)", unit),
      "Use 20 lb then rest (5 kg plate nearby)",
    );
  }
});

test("unknown unit behaves as lb; non-strings pass through", () => {
  assert.equal(beginnerHintForUnit("45–90 lb total (20–40 kg)", "stone"), "45–90 lb total");
  assert.equal(beginnerHintForUnit(null, "kg"), null);
  assert.equal(beginnerHintForUnit("", "kg"), "");
  assert.equal(beginnerHintForUnit(undefined, "lb"), undefined);
});
