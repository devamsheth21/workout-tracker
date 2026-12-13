// tick.js — exercise-level tick logging (pure helpers, unit-tested).
//
// The default card footer is one weight box + one big tick for the whole
// exercise, like the owner's personal site. Ticking writes one set row per
// prescribed set through the existing POST /api/me/sets endpoint, so the
// data model (and per-set detail editing behind the "sets" expand) is
// unchanged. Weights here are lb, matching the DB.

export function exerciseReps(exercise) {
  if (exercise.duration_seconds != null) return exercise.duration_seconds;
  return exercise.reps_max ?? exercise.reps_min ?? null;
}

// One payload per prescribed set. Unticking keeps the weight, done=0.
export function exerciseTickPayloads({ date, dayKey, exercise, weightLb, done }) {
  const reps = exerciseReps(exercise);
  const out = [];
  for (let i = 1; i <= exercise.sets; i++) {
    out.push({
      date,
      day_key: dayKey,
      exercise: exercise.name,
      set_no: i,
      weight: weightLb ?? null,
      reps,
      done: done ? 1 : 0,
    });
  }
  return out;
}

// savedBySetNo: Map or plain object keyed by set_no -> {weight, reps, done}
function savedAt(savedBySetNo, i) {
  if (!savedBySetNo) return undefined;
  return typeof savedBySetNo.get === "function" ? savedBySetNo.get(i) : savedBySetNo[i];
}

export function countDoneSets(exercise, savedBySetNo) {
  let done = 0;
  for (let i = 1; i <= exercise.sets; i++) {
    if (savedAt(savedBySetNo, i)?.done) done++;
  }
  return done;
}

export function isExerciseDone(exercise, savedBySetNo) {
  return exercise.sets > 0 && countDoneSets(exercise, savedBySetNo) === exercise.sets;
}

// Prefill for the single weight box: first logged weight among today's sets.
export function prefillWeightLb(exercise, savedBySetNo) {
  for (let i = 1; i <= exercise.sets; i++) {
    const w = savedAt(savedBySetNo, i)?.weight;
    if (w != null) return w;
  }
  return null;
}
