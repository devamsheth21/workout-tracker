// scale.js — text size / density steps (pure helpers, unit-tested).
//
// Three steps, chosen in Settings and persisted per device:
//   "s" Compact — one-line exercise rows, whole day on one phone screen
//   "m" Default — the standard FORGE look
//   "l" Large   — bigger type, padding, and tick targets
// app.js stamps the step on <html data-font-scale="…"> and styles.css does
// the rest; an inline pre-paint script in index.html applies the saved
// step before first paint so there is no flash of the wrong density.

export const FONT_SCALE_KEY = "forge_font_scale";
export const DEFAULT_FONT_SCALE = "m";

export const FONT_SCALES = [
  { id: "s", letter: "S", label: "Compact" },
  { id: "m", letter: "M", label: "Default" },
  { id: "l", letter: "L", label: "Large" },
];

// Anything unrecognized (missing, stale, hand-edited) falls back to Default.
export function normalizeFontScale(value) {
  return FONT_SCALES.some((s) => s.id === value) ? value : DEFAULT_FONT_SCALE;
}

export function isCompact(value) {
  return normalizeFontScale(value) === "s";
}
