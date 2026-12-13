# Plan schema v1

The plan is one JSON document stored in `plans.data_json` (one row per user).
It is validated server-side in the Worker (`worker/validatePlan.js`) on every
save, and mirrored client-side (`web/js/validate.js`) for inline feedback.
The server is the source of truth: a plan is only saved after it passes
server validation **and** the user confirms a preview rendered exactly as the
tracker will show it. Any validation error rejects the whole plan; a partial
plan is never saved, and the current plan is kept until the new one is
confirmed.

## Top level

| Field | Type | Rules |
| --- | --- | --- |
| `version` | integer | Must be `1`. |
| `name` | string | Required, 1–80 chars. Shown in the tracker header. |
| `days` | array | Required, 1–7 days. |

Unknown top-level fields are rejected.

## Day

| Field | Type | Rules |
| --- | --- | --- |
| `key` | string | Required, unique slug: `^[a-z0-9-]+$`. Stable identity for a day (logs reference it). |
| `label` | string | Required, 1–40 chars. Short tab label, e.g. `"Day 1"`. |
| `title` | string | Required, 1–80 chars. e.g. `"Upper Push + Core"`. |
| `note` | string \| null | Optional, ≤200 chars. Shown above the day's exercises. |
| `finisher` | string \| null | Optional, ≤200 chars. Shown as a finisher card at the end of the day. |
| `exercises` | array | Required, 1–10 exercises. |

Unknown day fields are rejected.

## Exercise

| Field | Type | Rules |
| --- | --- | --- |
| `name` | string | Required, 1–80 chars. Unique within its day (case-insensitive). |
| `sets` | integer | Required, 1–10. |
| `reps_min` | integer | 1–30. Set exactly one of reps or duration. |
| `reps_max` | integer | 1–30, `>= reps_min`. |
| `duration_seconds` | integer | 10–300. Timed moves (plank, cardio intervals). Set instead of reps, never both. |
| `rest_seconds` | integer | Required, 0–600. |
| `mode` | string | Required, one of `each` (per dumbbell / per side), `bar` (total bar weight), `stack` (machine stack), `bw` (bodyweight). |
| `demo_url` | string \| null | Optional. Full `https://` YouTube watch / `youtu.be` URL, or a direct `.gif` / `.mp4` URL. |
| `target` | string \| null | Optional, ≤80 chars. Muscle(s) trained, e.g. `"Chest, front delts, triceps"`. Drives the muscle diagram shown on the card. |
| `cue` | string \| null | Optional, ≤200 chars. Short form cue shown on the card. |
| `beginner` | string \| null | Optional, ≤120 chars. Beginner starting-weight hint shown on the card, e.g. `"Start light: 45–90 lb total (20–40 kg)"`. |
| `steps` | array \| null | Optional How-to advice: 1–6 short imperative steps, each 1–200 chars. Shown numbered in the card's "How to" expand. |
| `avoid` | string \| null | Optional, 1–240 chars. The one common mistake to avoid, shown as a callout under the steps. |
| `alt` | object \| null | Optional alternate version of the exercise shown inside the same card: `{ "label": "Smith machine version", "demo_url": "https://…" }`. `label` required ≤60 chars; `demo_url` required, same URL rules as `demo_url`. No other fields. |

Unknown exercise fields are rejected.

## Example

```json
{
  "version": 1,
  "name": "5-Day Split",
  "days": [
    {
      "key": "d1",
      "label": "Day 1",
      "title": "Upper Push + Core",
      "note": null,
      "finisher": null,
      "exercises": [
        {
          "name": "Bench Press (rig bar + bench)",
          "sets": 3,
          "reps_min": 8,
          "reps_max": 10,
          "rest_seconds": 90,
          "mode": "bar",
          "demo_url": "https://www.youtube.com/watch?v=gQ3afio08V8",
          "target": "Chest, front delts, triceps",
          "cue": "Bar touches mid-chest, elbows ~45°.",
          "steps": ["Lie flat, eyes under the bar, feet planted", "Lower under control to mid-chest", "Press up and slightly back"],
          "avoid": "Flaring elbows straight out to 90°."
        }
      ]
    }
  ]
}
```

## Error format

Validation failures return HTTP 400 with per-field errors:

```json
{ "ok": false, "error": "plan_invalid", "errors": [
  { "path": "days[0].exercises[2].reps_max", "message": "must be >= reps_min" }
] }
```

## Starter plan

`web/starter-plan.json` is Devam's current 5-day plan converted into this
schema (29 exercises). See `docs/starter-plan.md` for the conversion rules
and the special cases (plank duration, interval cardio, to-failure push-ups,
per-leg / per-side notes).
