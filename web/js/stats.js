// stats.js — pure aggregation helpers for the Progress screen.
// No DOM, no network: unit-tested in tests/stats.test.mjs.

function parseDate(dateStr) {
  return new Date(dateStr + "T12:00:00");
}
function fmtDate(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}
function addDays(dateStr, n) {
  const d = parseDate(dateStr);
  d.setDate(d.getDate() + n);
  return fmtDate(d);
}
// Monday of the week containing dateStr (weeks start Monday, like the calendar).
function mondayOf(dateStr) {
  const dow = (parseDate(dateStr).getDay() + 6) % 7; // Mon=0 … Sun=6
  return addDays(dateStr, -dow);
}

// visits: Map of dateStr -> Set of kinds ("gym" | "activity").
// Returns `weeks` entries, oldest -> newest, each { start, gym, activity }
// where start is that week's Monday (YYYY-MM-DD) and gym/activity count
// the days in the week marked with each kind (a both-day counts in both).
// The last entry is the week containing todayStr; days after todayStr
// never count, so the current week is partial.
export function weeklySessions(visits, todayStr, weeks = 12) {
  const thisMonday = mondayOf(todayStr);
  const out = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const start = addDays(thisMonday, -7 * w);
    let gym = 0;
    let activity = 0;
    for (let i = 0; i < 7; i++) {
      const ds = addDays(start, i);
      if (ds > todayStr) break;
      const kinds = visits.get(ds);
      if (!kinds) continue;
      if (kinds.has("gym")) gym++;
      if (kinds.has("activity")) activity++;
    }
    out.push({ start, gym, activity });
  }
  return out;
}
