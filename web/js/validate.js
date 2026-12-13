// validate.js — client-side mirror of worker/validatePlan.js, for inline
// feedback while editing. The server is the source of truth: every save
// goes through POST /api/me/plan (dry_run first, then save), which
// re-validates with the server validator. Keep the two in sync; the test
// suite (tests/validate.test.mjs) runs the same cases against both.

export const MODES = ["each", "bar", "stack", "bw"];

const isInt = (v) => typeof v === "number" && Number.isInteger(v);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function validatePlanClient(plan) {
  const errors = [];
  if (!isObj(plan)) return { ok: false, errors: [{ path: "", message: "plan must be an object" }] };
  const allowedPlan = new Set(["version", "name", "days"]);
  for (const k of Object.keys(plan)) if (!allowedPlan.has(k)) errors.push({ path: k, message: "unknown field" });
  if (plan.version !== 1) errors.push({ path: "version", message: "must be 1" });
  if (typeof plan.name !== "string" || plan.name.length < 1) errors.push({ path: "name", message: "is required" });
  else if (plan.name.length > 80) errors.push({ path: "name", message: "must be at most 80 characters" });
  if (!Array.isArray(plan.days)) {
    errors.push({ path: "days", message: "must be an array" });
    return { ok: false, errors };
  }
  if (plan.days.length < 1) errors.push({ path: "days", message: "must have at least 1 day" });
  if (plan.days.length > 7) errors.push({ path: "days", message: "must have at most 7 days" });
  const keys = new Set();
  plan.days.forEach((day, di) => {
    const dp = `days[${di}]`;
    if (!isObj(day)) { errors.push({ path: dp, message: "must be an object" }); return; }
    const allowedDay = new Set(["key", "label", "title", "note", "exercises", "finisher"]);
    for (const k of Object.keys(day)) if (!allowedDay.has(k)) errors.push({ path: `${dp}.${k}`, message: "unknown field" });
    if (typeof day.key !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(day.key)) errors.push({ path: `${dp}.key`, message: "must be a slug (lowercase letters, digits, hyphens)" });
    else if (keys.has(day.key)) errors.push({ path: `${dp}.key`, message: "duplicate day key" });
    else keys.add(day.key);
    if (typeof day.label !== "string" || !day.label) errors.push({ path: `${dp}.label`, message: "is required" });
    if (typeof day.title !== "string" || !day.title) errors.push({ path: `${dp}.title`, message: "is required" });
    if (day.note != null && (typeof day.note !== "string" || day.note.length > 200)) errors.push({ path: `${dp}.note`, message: "must be at most 200 characters" });
    if (day.finisher != null && (typeof day.finisher !== "string" || day.finisher.length > 200)) errors.push({ path: `${dp}.finisher`, message: "must be at most 200 characters" });
    if (!Array.isArray(day.exercises)) { errors.push({ path: `${dp}.exercises`, message: "must be an array" }); return; }
    if (day.exercises.length < 1) errors.push({ path: `${dp}.exercises`, message: "must have at least 1 exercise" });
    if (day.exercises.length > 10) errors.push({ path: `${dp}.exercises`, message: "must have at most 10 exercises" });
    const names = new Set();
    day.exercises.forEach((ex, ei) => {
      const ep = `${dp}.exercises[${ei}]`;
      if (!isObj(ex)) { errors.push({ path: ep, message: "must be an object" }); return; }
      const allowedEx = new Set(["name", "sets", "reps_min", "reps_max", "duration_seconds", "rest_seconds", "mode", "demo_url", "target", "cue", "beginner", "steps", "avoid", "alt"]);
      for (const k of Object.keys(ex)) if (!allowedEx.has(k)) errors.push({ path: `${ep}.${k}`, message: "unknown field" });
      if (typeof ex.name !== "string" || !ex.name) errors.push({ path: `${ep}.name`, message: "is required" });
      else if (ex.name.length > 80) errors.push({ path: `${ep}.name`, message: "must be at most 80 characters" });
      else if (names.has(ex.name)) errors.push({ path: `${ep}.name`, message: "duplicate exercise name in this day" });
      else names.add(ex.name);
      if (!isInt(ex.sets) || ex.sets < 1 || ex.sets > 10) errors.push({ path: `${ep}.sets`, message: "must be an integer 1–10" });
      const hasReps = ex.reps_min != null || ex.reps_max != null;
      const hasDur = ex.duration_seconds != null;
      if (hasDur && hasReps) errors.push({ path: ep, message: "set either reps or duration_seconds, not both" });
      else if (hasDur) {
        if (!isInt(ex.duration_seconds) || ex.duration_seconds < 10 || ex.duration_seconds > 300) errors.push({ path: `${ep}.duration_seconds`, message: "must be an integer 10–300" });
      } else if (hasReps) {
        if (!isInt(ex.reps_min) || ex.reps_min < 1 || ex.reps_min > 30) errors.push({ path: `${ep}.reps_min`, message: "must be an integer 1–30" });
        if (!isInt(ex.reps_max) || ex.reps_max < 1 || ex.reps_max > 30) errors.push({ path: `${ep}.reps_max`, message: "must be an integer 1–30" });
        else if (isInt(ex.reps_min) && ex.reps_max < ex.reps_min) errors.push({ path: `${ep}.reps_max`, message: "must be >= reps_min" });
      } else {
        errors.push({ path: ep, message: "set either reps (reps_min/reps_max) or duration_seconds" });
      }
      if (!isInt(ex.rest_seconds) || ex.rest_seconds < 0 || ex.rest_seconds > 600) errors.push({ path: `${ep}.rest_seconds`, message: "must be an integer 0–600" });
      if (!MODES.includes(ex.mode)) errors.push({ path: `${ep}.mode`, message: `must be one of ${MODES.join(", ")}` });
      if (ex.demo_url != null && typeof ex.demo_url === "string" && ex.demo_url !== "") {
        let ok = false;
        try {
          const u = new URL(ex.demo_url);
          ok = u.protocol === "https:" && ((u.hostname.endsWith("youtube.com") && u.pathname === "/watch" && u.searchParams.has("v")) || u.hostname === "youtu.be" || /\.(gif|mp4)$/i.test(u.pathname));
        } catch { ok = false; }
        if (!ok) errors.push({ path: `${ep}.demo_url`, message: "must be a YouTube watch URL or a direct .gif/.mp4 URL" });
      }
      if (ex.target != null && (typeof ex.target !== "string" || ex.target.length > 80)) errors.push({ path: `${ep}.target`, message: "must be at most 80 characters" });
      if (ex.cue != null && (typeof ex.cue !== "string" || ex.cue.length > 200)) errors.push({ path: `${ep}.cue`, message: "must be at most 200 characters" });
      if (ex.beginner != null && (typeof ex.beginner !== "string" || ex.beginner.length < 1 || ex.beginner.length > 120)) errors.push({ path: `${ep}.beginner`, message: "must be 1–120 characters" });
      if (ex.steps != null) {
        if (!Array.isArray(ex.steps)) {
          errors.push({ path: `${ep}.steps`, message: "must be an array of strings" });
        } else {
          if (ex.steps.length < 1 || ex.steps.length > 6) errors.push({ path: `${ep}.steps`, message: "must have 1-6 steps" });
          ex.steps.forEach((step, i) => {
            if (typeof step !== "string" || step.length < 1 || step.length > 200) errors.push({ path: `${ep}.steps[${i}]`, message: "must be 1–200 characters" });
          });
        }
      }
      if (ex.avoid != null && (typeof ex.avoid !== "string" || ex.avoid.length < 1 || ex.avoid.length > 240)) errors.push({ path: `${ep}.avoid`, message: "must be 1–240 characters" });
      if (ex.alt != null) {
        if (!isObj(ex.alt)) {
          errors.push({ path: `${ep}.alt`, message: "must be an object" });
        } else {
          for (const k of Object.keys(ex.alt)) if (!["label", "demo_url"].includes(k)) errors.push({ path: `${ep}.alt.${k}`, message: "unknown field" });
          if (typeof ex.alt.label !== "string" || !ex.alt.label) errors.push({ path: `${ep}.alt.label`, message: "is required" });
          else if (ex.alt.label.length > 60) errors.push({ path: `${ep}.alt.label`, message: "must be at most 60 characters" });
          if (ex.alt.demo_url == null) {
            errors.push({ path: `${ep}.alt.demo_url`, message: "is required" });
          } else if (typeof ex.alt.demo_url !== "string") {
            errors.push({ path: `${ep}.alt.demo_url`, message: "must be a string" });
          } else {
            let ok = false;
            try {
              const u = new URL(ex.alt.demo_url);
              ok = u.protocol === "https:" && ((u.hostname.endsWith("youtube.com") && u.pathname === "/watch" && u.searchParams.has("v")) || u.hostname === "youtu.be" || /\.(gif|mp4)$/i.test(u.pathname));
            } catch { ok = false; }
            if (!ok) errors.push({ path: `${ep}.alt.demo_url`, message: "must be a YouTube watch URL or a direct .gif/.mp4 URL" });
          }
        }
      }
    });
  });
  return { ok: errors.length === 0, errors };
}

export function formatErrors(errors) {
  return errors.map((e) => `${e.path || "(plan)"}: ${e.message}`).join("; ");
}
