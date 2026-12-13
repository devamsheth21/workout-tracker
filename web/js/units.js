// units.js — display-unit helpers (pure, unit-tested).
//
// Beginner hints are free text in the plan schema, and the seeded
// templates write them dual-unit, e.g.
//   "Start light: 45–90 lb total (20–40 kg) · start with the empty bar"
//   "Start light: 20–30 lb each hand (10–14 kg)"
// Rendering picks the half matching the user's selected unit so the
// card never shows both. Hints without the dual-unit pattern (custom
// plans, "bodyweight", single-unit text) render unchanged.

const NUM = String.raw`\d+(?:\.\d+)?`;
const RANGE = String.raw`${NUM}(?:\s*[–—-]\s*${NUM})?`;
// Qualifiers the seeds (and sensible custom hints) put between the lb
// range and the kg parenthetical. Anything else means the parenthetical
// probably isn't a unit conversion, so we leave the text alone.
const QUALIFIER = String.raw`(?:each hand|per hand|each side|per side|total|stack|added|each)`;
const DUAL_UNIT = new RegExp(
  String.raw`(${RANGE})\s*lb\b(\s+${QUALIFIER})?\s*\((${RANGE})\s*kg\)`,
  "gi",
);

// beginnerHintForUnit(text, unit) — unit is "lb" or "kg" (anything else
// behaves as "lb", matching app.js unit()).
export function beginnerHintForUnit(text, unit) {
  if (typeof text !== "string" || !text) return text;
  const kg = unit === "kg";
  return text
    .replace(DUAL_UNIT, (_m, lbRange, qualifier, kgRange) => {
      const q = qualifier || "";
      return kg ? `${kgRange} kg${q}` : `${lbRange} lb${q}`;
    })
    .replace(/\s{2,}/g, " ")
    .trim();
}
