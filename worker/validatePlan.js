// validatePlan.js — server-side validator for the v1 plan schema.
// Pure module: no Worker/Node APIs, so it can be unit-tested anywhere.
// Rules: docs/schema.md. Strict schema: unknown fields are rejected.
// Errors are per-field, e.g. `days[0].exercises[2].reps_max: must be >= reps_min`,
// specific enough to paste back into an LLM (this is what makes the later
// AI route work).

export const MODES = ["each", "bar", "stack", "bw"];

const PLAN_FIELDS = new Set(["version", "name", "days"]);
const DAY_FIELDS = new Set(["key", "label", "title", "note", "exercises", "finisher"]);
const EXERCISE_FIELDS = new Set([
  "name",
  "sets",
  "reps_min",
  "reps_max",
  "duration_seconds",
  "rest_seconds",
  "mode",
  "demo_url",
  "target",
  "cue",
  "beginner",
  "steps",
  "avoid",
  "alt",
]);
const ALT_FIELDS = new Set(["label", "demo_url"]);

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function isInt(v) {
  return typeof v === "number" && Number.isInteger(v);
}

function checkUnknown(obj, allowed, path, errors) {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) errors.push({ path: path ? `${path}.${k}` : k, message: "unknown field" });
  }
}

function checkString(v, path, errors, { required = false, max = null, min = 1 } = {}) {
  if (v === undefined || v === null) {
    if (required) errors.push({ path, message: "is required" });
    return;
  }
  if (typeof v !== "string") {
    errors.push({ path, message: "must be a string" });
    return;
  }
  if (v.length < min) errors.push({ path, message: `must be at least ${min} character(s)` });
  if (max !== null && v.length > max) errors.push({ path, message: `must be at most ${max} characters` });
}

function checkInt(v, path, errors, { required = false, min = null, max = null, nullable = false } = {}) {
  if (v === undefined || v === null) {
    if (required) errors.push({ path, message: "is required" });
    else if (v === undefined && !nullable) errors.push({ path, message: "is required" });
    return;
  }
  if (!isInt(v)) {
    errors.push({ path, message: "must be an integer" });
    return;
  }
  if (min !== null && v < min) errors.push({ path, message: `must be >= ${min}` });
  if (max !== null && v > max) errors.push({ path, message: `must be <= ${max}` });
}

function checkDemoUrl(v, path, errors) {
  if (v === undefined || v === null) return;
  if (typeof v !== "string") {
    errors.push({ path, message: "must be a string" });
    return;
  }
  let ok = false;
  try {
    const u = new URL(v);
    ok =
      u.protocol === "https:" &&
      (((u.hostname === "www.youtube.com" || u.hostname === "youtube.com") && u.pathname === "/watch" && u.searchParams.has("v")) ||
        u.hostname === "youtu.be" ||
        /\.(gif|mp4)$/i.test(u.pathname));
  } catch {
    ok = false;
  }
  if (!ok) errors.push({ path, message: "must be a YouTube watch URL or a direct .gif/.mp4 URL" });
}

function validateExercise(ex, path, errors) {
  if (!isPlainObject(ex)) {
    errors.push({ path, message: "must be an object" });
    return;
  }
  checkUnknown(ex, EXERCISE_FIELDS, path, errors);
  checkString(ex.name, `${path}.name`, errors, { required: true, max: 80 });
  checkInt(ex.sets, `${path}.sets`, errors, { required: true, min: 1, max: 10 });

  const hasReps = ex.reps_min !== undefined && ex.reps_min !== null;
  const hasRepsMax = ex.reps_max !== undefined && ex.reps_max !== null;
  const hasDuration = ex.duration_seconds !== undefined && ex.duration_seconds !== null;
  if (hasReps || hasRepsMax || hasDuration) {
    // Exactly one of reps / duration must be set.
    if (hasDuration && (hasReps || hasRepsMax)) {
      errors.push({ path, message: "set either reps or duration_seconds, not both" });
    } else if (hasDuration) {
      checkInt(ex.duration_seconds, `${path}.duration_seconds`, errors, { required: true, min: 10, max: 300 });
    } else {
      checkInt(ex.reps_min, `${path}.reps_min`, errors, { required: true, min: 1, max: 30 });
      checkInt(ex.reps_max, `${path}.reps_max`, errors, { required: true, min: 1, max: 30 });
      if (isInt(ex.reps_min) && isInt(ex.reps_max) && ex.reps_max < ex.reps_min) {
        errors.push({ path: `${path}.reps_max`, message: "must be >= reps_min" });
      }
    }
  } else {
    errors.push({ path, message: "set either reps (reps_min/reps_max) or duration_seconds" });
  }

  checkInt(ex.rest_seconds, `${path}.rest_seconds`, errors, { required: true, min: 0, max: 600 });
  if (ex.mode === undefined || ex.mode === null) {
    errors.push({ path: `${path}.mode`, message: "is required" });
  } else if (!MODES.includes(ex.mode)) {
    errors.push({ path: `${path}.mode`, message: `must be one of ${MODES.join(", ")}` });
  }
  checkDemoUrl(ex.demo_url, `${path}.demo_url`, errors);
  checkString(ex.target, `${path}.target`, errors, { max: 80 });
  checkString(ex.cue, `${path}.cue`, errors, { max: 200 });
  // Optional beginner starting-weight hint, shown on the exercise card.
  checkString(ex.beginner, `${path}.beginner`, errors, { max: 120 });
  // Optional How-to advice: 1-6 short steps plus one "avoid" line,
  // shown in the card's How to expand.
  if (ex.steps !== undefined && ex.steps !== null) {
    if (!Array.isArray(ex.steps)) {
      errors.push({ path: `${path}.steps`, message: "must be an array of strings" });
    } else {
      if (ex.steps.length < 1 || ex.steps.length > 6) {
        errors.push({ path: `${path}.steps`, message: "must have 1-6 steps" });
      }
      ex.steps.forEach((step, i) => checkString(step, `${path}.steps[${i}]`, errors, { required: true, max: 200 }));
    }
  }
  checkString(ex.avoid, `${path}.avoid`, errors, { max: 240 });
  // Optional alternate version of the exercise (e.g. smith machine instead
  // of dumbbells), rendered inside the same card under the main demo.
  if (ex.alt !== undefined && ex.alt !== null) {
    if (!isPlainObject(ex.alt)) {
      errors.push({ path: `${path}.alt`, message: "must be an object" });
    } else {
      checkUnknown(ex.alt, ALT_FIELDS, `${path}.alt`, errors);
      checkString(ex.alt.label, `${path}.alt.label`, errors, { required: true, max: 60 });
      if (ex.alt.demo_url === undefined || ex.alt.demo_url === null) {
        errors.push({ path: `${path}.alt.demo_url`, message: "is required" });
      } else {
        checkDemoUrl(ex.alt.demo_url, `${path}.alt.demo_url`, errors);
      }
    }
  }
}

function validateDay(day, path, errors) {
  if (!isPlainObject(day)) {
    errors.push({ path, message: "must be an object" });
    return;
  }
  checkUnknown(day, DAY_FIELDS, path, errors);
  checkString(day.key, `${path}.key`, errors, { required: true, max: 40 });
  if (typeof day.key === "string" && !/^[a-z0-9][a-z0-9-]*$/.test(day.key)) {
    errors.push({ path: `${path}.key`, message: "must be a slug (lowercase letters, digits, hyphens)" });
  }
  checkString(day.label, `${path}.label`, errors, { required: true, max: 40 });
  checkString(day.title, `${path}.title`, errors, { required: true, max: 80 });
  checkString(day.note, `${path}.note`, errors, { max: 200 });
  checkString(day.finisher, `${path}.finisher`, errors, { max: 200 });
  if (!Array.isArray(day.exercises)) {
    errors.push({ path: `${path}.exercises`, message: "must be an array" });
    return;
  }
  if (day.exercises.length < 1) errors.push({ path: `${path}.exercises`, message: "must have at least 1 exercise" });
  if (day.exercises.length > 10) errors.push({ path: `${path}.exercises`, message: "must have at most 10 exercises" });
  const names = new Set();
  day.exercises.forEach((ex, i) => {
    validateExercise(ex, `${path}.exercises[${i}]`, errors);
    if (isPlainObject(ex) && typeof ex.name === "string") {
      if (names.has(ex.name)) errors.push({ path: `${path}.exercises[${i}].name`, message: "duplicate exercise name in this day" });
      names.add(ex.name);
    }
  });
}

/**
 * Validate a plan object against the v1 schema.
 * @returns {{ ok: boolean, errors: Array<{path: string, message: string}> }}
 */
export function validatePlan(plan) {
  const errors = [];
  if (!isPlainObject(plan)) {
    return { ok: false, errors: [{ path: "", message: "plan must be an object" }] };
  }
  checkUnknown(plan, PLAN_FIELDS, "", errors);
  if (plan.version !== 1) {
    errors.push({ path: "version", message: "must be 1" });
  }
  checkString(plan.name, "name", errors, { required: true, max: 80 });
  if (!Array.isArray(plan.days)) {
    errors.push({ path: "days", message: "must be an array" });
    return { ok: false, errors };
  }
  if (plan.days.length < 1) errors.push({ path: "days", message: "must have at least 1 day" });
  if (plan.days.length > 7) errors.push({ path: "days", message: "must have at most 7 days" });
  const keys = new Set();
  plan.days.forEach((day, i) => {
    validateDay(day, `days[${i}]`, errors);
    if (isPlainObject(day) && typeof day.key === "string") {
      if (keys.has(day.key)) errors.push({ path: `days[${i}].key`, message: "duplicate day key" });
      keys.add(day.key);
    }
  });
  return { ok: errors.length === 0, errors };
}

/** Human-readable one-line summary of validation errors. */
export function formatErrors(errors) {
  return errors.map((e) => `${e.path || "(plan)"}: ${e.message}`).join("; ");
}
