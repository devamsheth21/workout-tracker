// nextday.js — which workout day the tracker opens on (pure helper).
//
// Opening the app should land on the day you're due to train, not always
// Day 1: if you already logged done sets today, resume that day; else open
// the day after your most recent logged workout, wrapping to the first day
// after the last. No logged history (or a last day that isn't in the active
// plan, e.g. after switching splits) opens the first day.
//
// recentDone rows are {date, day_key} for days with done sets, newest first
// (from GET /api/me/stats). Rows that aren't done sets (done === 0, or
// activity visits) are ignored, as are future-dated rows.

export function initialDayKey(days, today, recentDone) {
  if (!days || days.length === 0) return null;
  const first = days[0].key;
  const rows = (recentDone || []).filter(
    (r) => r && r.date && r.day_key && r.date <= today && r.done !== 0 && r.kind !== "activity",
  );
  if (rows.length === 0) return first;
  // Most recent date wins; ties keep the server's newest-first order
  // (most recently updated day first).
  const latest = rows.reduce((a, b) => (b.date > a.date ? b : a));
  const idx = days.findIndex((d) => d.key === latest.day_key);
  if (idx === -1) return first;
  if (latest.date === today) return latest.day_key;
  return days[(idx + 1) % days.length].key;
}
