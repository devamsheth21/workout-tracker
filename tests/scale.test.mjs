// scale.test.mjs — text size / density step helpers.
import test from "node:test";
import assert from "node:assert/strict";
import {
  FONT_SCALES,
  FONT_SCALE_KEY,
  DEFAULT_FONT_SCALE,
  normalizeFontScale,
  isCompact,
} from "../web/js/scale.js";

test("three steps S/M/L in order, M is the default", () => {
  assert.deepEqual(FONT_SCALES.map((s) => s.id), ["s", "m", "l"]);
  assert.deepEqual(FONT_SCALES.map((s) => s.label), ["Compact", "Default", "Large"]);
  assert.equal(DEFAULT_FONT_SCALE, "m");
  assert.equal(FONT_SCALE_KEY, "forge_font_scale");
});

test("normalize passes valid steps through", () => {
  assert.equal(normalizeFontScale("s"), "s");
  assert.equal(normalizeFontScale("m"), "m");
  assert.equal(normalizeFontScale("l"), "l");
});

test("normalize falls back to Default for missing/stale/garbage values", () => {
  for (const v of [null, undefined, "", "S", "compact", "xl", 0, 1, {}, []]) {
    assert.equal(normalizeFontScale(v), "m", `value: ${String(v)}`);
  }
});

test("isCompact only for the compact step", () => {
  assert.equal(isCompact("s"), true);
  assert.equal(isCompact("m"), false);
  assert.equal(isCompact("l"), false);
  assert.equal(isCompact(null), false);
});
