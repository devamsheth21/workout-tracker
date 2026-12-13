// planfmt.js — pure helpers shared by the tracker and the plan editor.
// No DOM, no network: unit-tested in tests/planfmt.test.mjs.

// One static muscle image per major group (web/assets/muscles/<group>.jpg).
// The first muscle listed in an exercise's `target` decides the image,
// because the first muscle is the prime mover. Returns null when there is
// no muscle to show (e.g. conditioning).
export const MUSCLE_GROUPS = [
  "chest",
  "back",
  "shoulders",
  "biceps",
  "triceps",
  "quads",
  "hamstrings",
  "glutes",
  "calves",
  "core",
];

export function muscleGroupFor(target) {
  if (!target || typeof target !== "string") return null;
  const first = target.split(",")[0].trim().toLowerCase();
  if (/chest|pec/.test(first)) return "chest";
  if (/lat|back/.test(first)) return "back";
  if (/shoulder|delt/.test(first)) return "shoulders";
  if (/bicep|forearm/.test(first)) return "biceps";
  if (/tricep/.test(first)) return "triceps";
  if (/quad/.test(first)) return "quads";
  if (/hamstring/.test(first)) return "hamstrings";
  if (/glute/.test(first)) return "glutes";
  if (/calf|calves/.test(first)) return "calves";
  if (/ab|core|oblique|hip flexor/.test(first)) return "core";
  return null;
}

export function muscleImageFor(target) {
  const g = muscleGroupFor(target);
  if (!g) return null;
  // Vendored freely-licensed diagrams; see assets/muscles/ATTRIBUTION.md.
  const files = {
    chest: "chest.jpg",
    back: "back.jpg",
    shoulders: "shoulders.jpg",
    biceps: "biceps.jpg",
    triceps: "triceps.jpg",
    quads: "quads.jpg",
    hamstrings: "hamstrings.jpg",
    glutes: "glutes.jpg",
    calves: "calves.jpg",
    core: "core.jpg",
  };
  return `assets/muscles/${files[g]}`;
}

export function formatDuration(totalSeconds) {
  if (totalSeconds == null) return "";
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return s === 0 ? `${m}:00` : `${m}:${String(s).padStart(2, "0")}`;
}

// "3 × 8–10" / "3 × 10" / "3 × 50s" / "8 × 3:00"
export function formatSetsReps(ex) {
  if (ex.duration_seconds != null) return `${ex.sets} × ${formatDuration(ex.duration_seconds)}`;
  if (ex.reps_min === ex.reps_max) return `${ex.sets} × ${ex.reps_min}`;
  return `${ex.sets} × ${ex.reps_min}–${ex.reps_max}`;
}

export function formatRest(restSeconds) {
  if (restSeconds == null || restSeconds === 0) return "—";
  // Matches the old site's convention: "90s", "2 min".
  if (restSeconds < 120) return `${restSeconds}s`;
  if (restSeconds % 60 === 0) return `${restSeconds / 60} min`;
  return formatDuration(restSeconds);
}

export const MODE_LABELS = {
  each: "per hand",
  bar: "total incl. bar",
  stack: "machine stack",
  bw: "bodyweight",
};

export function modeLabel(mode) {
  return MODE_LABELS[mode] || mode;
}

// Suggestions for the exercise-name field in the plan editor.
// A small built-in list; the field is free text, this is only a shortcut.
export const EXERCISE_SUGGESTIONS = [
  "Bench Press",
  "Incline DB Press",
  "Incline Smith Press",
  "DB Shoulder Press",
  "DB Lateral Raise",
  "Cable Triceps Pushdown",
  "Cable Fly",
  "Plank",
  "Back Squat",
  "DB Romanian Deadlift",
  "DB Walking Lunge",
  "Leg Curl",
  "DB Standing Calf Raise",
  "Hanging Knee Raise",
  "Hanging Leg Raise",
  "Bicycle Crunch",
  "Russian Twist",
  "Side Plank",
  "Lat Pulldown",
  "Cable Seated Row",
  "Cable Face Pull",
  "DB Hammer Curl",
  "DB Bicep Curl",
  "Push-up",
  "Leg Extension",
  "Hip Thrust",
  "DB Glute Bridge",
  "DB Reverse Lunge",
  "Bulgarian Split Squat",
  "Overhead Press",
  "Deadlift",
  "Seated DB Curl",
  "Triceps Rope Pushdown",
  "Leg Press",
  "Seated Calf Raise",
  "Mountain Climbers",
  "Interval Cardio",
];

// Prompt users paste into their own AI (ChatGPT/Claude/etc.) so it writes
// their plan in the exact v1 JSON schema the importer validates. Keep the
// rules and example in sync with worker/validatePlan.js; a test parses the
// example out of this prompt and validates it.
export function buildImportPrompt() {
  return `Convert my workout plan into JSON for my workout tracker app. I will describe or paste my plan after this prompt. If I haven't given you the plan yet, ask me for it (days, exercises, sets, reps) and wait.

Output ONLY the JSON, in a single code block, with no explanation before or after. Follow these rules exactly; the app rejects anything else:

- Top level: {"version": 1, "name": "...", "days": [...]}. No other fields anywhere; unknown fields are rejected.
- "name": plan name, max 80 characters.
- "days": 1 to 7 days. Each day: {"key", "label", "title", "exercises"} plus optional "note" and "finisher" (max 200 chars each).
  - "key": unique slug, lowercase letters/digits/hyphens, e.g. "day-1".
  - "label": short tab label, e.g. "Day 1" (max 40 chars).
  - "title": e.g. "Upper Push + Core" (max 80 chars).
  - "exercises": 1 to 10 exercises, names unique within the day.
- Each exercise: {"name", "sets", "rest_seconds", "mode"} plus EITHER reps OR duration, plus optional fields below.
  - "name": max 80 chars.
  - "sets": integer 1-10.
  - Reps: "reps_min" and "reps_max", integers 1-30, reps_max >= reps_min. For a fixed rep count set both equal. For to-failure sets use a range like 8-12.
  - OR timed: "duration_seconds", integer 10-300 (e.g. plank 50). Never set both reps and duration.
  - "rest_seconds": integer 0-600 (typical: 60-120).
  - "mode": how weight is counted. "each" = dumbbells, per hand. "bar" = barbell/smith, total including bar. "stack" = machine/cable stack value. "bw" = bodyweight.
  - Optional "target": main muscle, e.g. "Chest" (max 80 chars).
  - Optional "cue": one short form cue (max 200 chars).
  - Optional "beginner": starting-weight hint, e.g. "Start light: 10-15 lb per hand" (max 120 chars).
  - Optional "steps": How-to advice, 1-6 short imperative steps (max 200 chars each), e.g. ["Lie flat, feet planted", "Lower to mid-chest", "Press up"].
  - Optional "avoid": the one common mistake to avoid (max 240 chars), e.g. "Flaring elbows to 90 degrees".
  - Optional "demo_url": only a YouTube watch URL (https://www.youtube.com/watch?v=...) or direct .gif/.mp4 link. Omit if unsure; never invent a video id.
  - Optional "alt": {"label": "Smith machine version", "demo_url": "..."} for an alternate version of the exercise. Omit unless I asked for one.
- Use sensible defaults for anything I didn't specify (rest 60-90s, mode by equipment) instead of asking follow-ups.
- All numbers must be integers, not strings.

Example of the exact format (one day shown; include all my days):

\`\`\`json
{
  "version": 1,
  "name": "My 3-Day Split",
  "days": [
    {
      "key": "day-1",
      "label": "Day 1",
      "title": "Upper Push + Core",
      "note": "Warm up 5 min first",
      "finisher": "Dead hang 2 x 30s",
      "exercises": [
        {
          "name": "Bench Press",
          "sets": 3,
          "reps_min": 8,
          "reps_max": 10,
          "rest_seconds": 90,
          "mode": "bar",
          "target": "Chest",
          "cue": "Feet planted, bar to mid-chest",
          "beginner": "Start light: 45-90 lb total, start with the empty bar",
          "steps": ["Lie flat, eyes under the bar, feet planted", "Grip just wider than shoulders and unrack", "Lower under control to mid-chest", "Press up and slightly back"],
          "avoid": "Flaring elbows straight out to 90 degrees"
        },
        {
          "name": "Incline DB Press",
          "sets": 3,
          "reps_min": 10,
          "reps_max": 12,
          "rest_seconds": 60,
          "mode": "each",
          "target": "Chest"
        },
        {
          "name": "Plank",
          "sets": 3,
          "duration_seconds": 50,
          "rest_seconds": 45,
          "mode": "bw",
          "target": "Core"
        }
      ]
    }
  ]
}
\`\`\`

Here is my plan:`;
}
