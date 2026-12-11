# Starter plan — conversion notes

`web/starter-plan.json` is Devam's current personal 5-day plan, converted
from his `devamsheth21/workout` tracker into the v1 plan schema
(see `docs/schema.md`). 5 days, 29 exercises, name `"5-Day Split"`.

## Source

- Plan days, exercise names, sets/reps strings and rest strings: the
  `mainDays` table in `Neptune-Gym-Workout-Plan.html` (cloned read-only).
- Demo videos: the `DEMOS` registry in the same file. Demo slugs became full
  YouTube watch URLs (`https://www.youtube.com/watch?v=<id>`).
- Weight mode (`each` / `bar` / `bw` / `stack`): the `BEGINNER` table's mode
  flags in the same file. Exercises with no flag default to `stack`.

## Conversion rules

- `"3 × 8–10"` → `sets: 3, reps_min: 8, reps_max: 10`.
- `"3 × 10"` → `sets: 3, reps_min: 10, reps_max: 10`.
- `"3 × 12/leg"` → reps as written, with `"Per leg."` appended to the cue.
- `"2 × 30s/side"` → duration as written, with `"Per side."` appended to the cue.
- Rest `"90s"` → `rest_seconds: 90`; `"2 min"` → `120`.
- `target` is the muscle string from the source plan; `cue` is the source
  coaching cue.

## Special cases (judgement calls, not in the source data)

| Exercise | Source | Modelled as |
| --- | --- | --- |
| Plank | `3 × 40–60s` | `duration_seconds: 50` (midpoint of the range). |
| Interval Cardio | `8 rounds` | `sets: 8, duration_seconds: 180` (1 min hard / 2 min easy, per its cue). |
| Push-up | `2 × to failure` | `reps_min: 8, reps_max: 12`, cue carries the to-failure instruction. |
| DB Glute Bridge | one dumbbell across the hips; no mode flag in `BEGINNER` | `mode: "bar"` (total weight — one dumbbell, not per side). |
| Incline DB Press | primary dumbbell demo `8iPEnn-ltC8`; alternate smith demo `VXaBbUYMfIs` also exists on the personal site | Only the primary dumbbell demo is in v1. The smith alternate is a possible later addition (the schema allows one `demo_url` per exercise). |

## Regenerating

The conversion was a one-off script (`/tmp/convert.cjs`, not in this repo).
If the personal plan changes, edit `web/starter-plan.json` by hand (or
re-run the extraction from a fresh read-only clone) and re-validate with:

```bash
node -e "import('./worker/validatePlan.js').then(async ({validatePlan}) => {
  const fs = await import('fs');
  const p = JSON.parse(fs.readFileSync('./web/starter-plan.json','utf8'));
  console.log(validatePlan(p));
})"
```
