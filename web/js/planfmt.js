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
