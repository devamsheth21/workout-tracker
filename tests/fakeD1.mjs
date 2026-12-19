// fakeD1.mjs — minimal in-memory stand-in for Cloudflare D1, implementing
// exactly the SQL shapes worker.js uses. Used by tests/api.test.mjs only;
// never shipped to production.
export function createFakeD1({ legacy = false, noFeedback = false } = {}) {
  // legacy: simulate the pre-migration DB (no split_plans table, no
  // users.active_slot column) so the Worker's fallback path is testable.
  const usersByEmail = new Map(); // email -> {id, email, created_at}
  const usersById = new Map();
  const tokens = []; // {email, token_hash, expires_at, used, created_at}
  const sessions = new Map(); // token_hash -> {user_id, expires_at, created_at}
  const plans = new Map(); // user_id -> {name, data_json, updated_at}
  const splitPlans = new Map(); // `${user_id}|${slot}` -> {slot, name, data_json, updated_at}
  const visits = new Set(); // `${user_id}|${date}|${kind}`
  const bodyWeights = new Map(); // `${user_id}|${date}` -> row
  const sets = new Map(); // `${user_id}|${date}|${day_key}|${exercise}|${set_no}` -> row
  const feedback = new Map(); // id -> {id, user_id, email, category, message, status, created_at}

  const norm = (sql) => sql.replace(/\s+/g, " ").trim();

  function exec(sql, args) {
    const q = norm(sql);
    const first = () => {
      const { results } = all();
      return results[0] ?? null;
    };
    const all = () => ({ results: query() });
    const run = () => ({ success: true, meta: { changes: mutate() } });

    function query() {
      if (q.startsWith("SELECT COUNT(*) AS n FROM login_tokens")) {
        const [email, since] = args;
        return [{ n: tokens.filter((t) => t.email === email && t.created_at > since).length }];
      }
      if (q.startsWith("SELECT email FROM login_tokens")) {
        const [hash, now] = args;
        const t = tokens.find((x) => x.token_hash === hash && x.used === 0 && x.expires_at > now);
        return t ? [{ email: t.email }] : [];
      }
      if (q.startsWith("SELECT id FROM users")) {
        const u = usersByEmail.get(args[0]);
        return u ? [{ id: u.id }] : [];
      }
      if (q.startsWith("SELECT s.user_id AS user_id")) {
        const [hash, now] = args;
        const s = sessions.get(hash);
        if (!s || s.expires_at <= now) return [];
        const u = usersById.get(s.user_id);
        return u ? [{ user_id: u.id, email: u.email, expires_at: s.expires_at }] : [];
      }
      if (q.startsWith("SELECT name, data_json, updated_at FROM plans")) {
        const p = plans.get(args[0]);
        return p ? [{ ...p }] : [];
      }
      if (q.startsWith("SELECT date, kind FROM visits WHERE user_id = ? AND date >=")) {
        const [uid, from, to] = args;
        return [...visits]
          .filter((k) => k.startsWith(uid + "|"))
          .map((k) => { const [date, kind] = k.slice(uid.length + 1).split("|"); return { date, kind }; })
          .filter((r) => r.date >= from && r.date <= to)
          .sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
      }
      if (q.startsWith("SELECT date, kind FROM visits WHERE user_id = ? ORDER BY date DESC")) {
        const [uid] = args;
        return [...visits]
          .filter((k) => k.startsWith(uid + "|"))
          .map((k) => { const [date, kind] = k.slice(uid.length + 1).split("|"); return { date, kind }; })
          .sort((a, b) => b.date.localeCompare(a.date));
      }
      if (q.startsWith("SELECT date, weight_lb FROM body_weights")) {
        const [uid, from, to] = args;
        return [...bodyWeights.values()]
          .filter((r) => r.user_id === uid && r.date >= from && r.date <= to)
          .sort((a, b) => a.date.localeCompare(b.date))
          .map(({ date, weight_lb }) => ({ date, weight_lb }));
      }
      if (q.startsWith("SELECT day_key, exercise, set_no, weight, reps, done FROM sets")) {
        const [uid, date] = args;
        return [...sets.values()]
          .filter((s) => s.user_id === uid && s.date === date)
          .sort((a, b) => (a.day_key + a.exercise + a.set_no).localeCompare(b.day_key + b.exercise + b.set_no))
          .map(({ day_key, exercise, set_no, weight, reps, done }) => ({ day_key, exercise, set_no, weight, reps, done }));
      }
      if (q.startsWith("SELECT date, day_key, set_no, weight, reps, done FROM sets")) {
        const [uid, exercise] = args;
        return [...sets.values()]
          .filter((s) => s.user_id === uid && s.exercise === exercise)
          .sort((a, b) => (b.date + String(b.set_no)).localeCompare(a.date + String(a.set_no)))
          .slice(0, 100)
          .map(({ date, day_key, set_no, weight, reps, done }) => ({ date, day_key, set_no, weight, reps, done }));
      }
      if (q.startsWith("SELECT date, day_key FROM sets WHERE user_id = ? AND done = 1")) {
        const [uid] = args;
        const seen = new Map();
        for (const s of sets.values()) {
          if (s.user_id !== uid || s.done !== 1) continue;
          const k = `${s.date}|${s.day_key}`;
          if (!seen.has(k) || (s.updated_at || "") > (seen.get(k).updated_at || "")) seen.set(k, s);
        }
        return [...seen.values()]
          .sort((a, b) => b.date.localeCompare(a.date) || (b.updated_at || "").localeCompare(a.updated_at || ""))
          .slice(0, 5)
          .map(({ date, day_key }) => ({ date, day_key }));
      }
      if (q.startsWith("SELECT exercise, weight, reps, date FROM sets")) {
        const [uid] = args;
        return [...sets.values()]
          .filter((s) => s.user_id === uid && s.weight !== null && s.weight !== undefined)
          .sort((a, b) => b.weight - a.weight)
          .map(({ exercise, weight, reps, date }) => ({ exercise, weight, reps, date }));
      }
      if (q.startsWith("SELECT slot FROM split_plans")) {
        if (legacy) throw new Error("no such table: split_plans");
        return [...splitPlans.values()].slice(0, 1).map((r) => ({ slot: r.slot }));
      }
      if (q.startsWith("SELECT active_slot FROM users")) {
        if (legacy) throw new Error("no such column: active_slot");
        const u = usersById.get(args[0]);
        if (args.length && !u) return [];
        return [{ active_slot: u ? (u.active_slot ?? null) : null }];
      }
      if (q.startsWith("SELECT slot, name, data_json, updated_at FROM split_plans")) {
        if (legacy) throw new Error("no such table: split_plans");
        return [...splitPlans.entries()]
          .filter(([k]) => k.startsWith(args[0] + "|"))
          .map(([, r]) => ({ ...r }));
      }
      // --- admin stats aggregates (worker.js handleAdminStats) ---
      const visitRows = () =>
        [...visits].map((k) => {
          const [user_id, date, kind] = k.split("|");
          return { user_id, date, kind };
        });
      const activePairs = () => {
        const seen = new Set();
        const out = [];
        for (const r of [...visitRows(), ...sets.values()]) {
          const k = `${r.user_id}|${r.date}`;
          if (!seen.has(k)) { seen.add(k); out.push({ user_id: r.user_id, date: r.date }); }
        }
        return out;
      };
      if (q.startsWith("SELECT (SELECT COUNT(*) FROM users) AS users")) {
        const [now] = args;
        return [{
          users: usersById.size,
          plans: plans.size,
          visits: visits.size,
          sets: sets.size,
          active_sessions: [...sessions.values()].filter((s) => s.expires_at > now).length,
        }];
      }
      if (q.startsWith("SELECT SUM(CASE WHEN substr(created_at")) {
        const [today, d7] = args;
        const days = [...usersById.values()].map((u) => u.created_at.slice(0, 10));
        return [{
          today: days.filter((d) => d === today).length,
          last7: days.filter((d) => d >= d7).length,
        }];
      }
      if (q.startsWith("SELECT COUNT(DISTINCT CASE WHEN date = ?")) {
        const [today, d7, d28] = args;
        const pairs = activePairs();
        const uniq = (pred) => new Set(pairs.filter(pred).map((r) => r.user_id)).size;
        return [{
          dau: uniq((r) => r.date === today),
          wau: uniq((r) => r.date >= d7),
          mau: uniq((r) => r.date >= d28),
        }];
      }
      if (q.startsWith("SELECT substr(created_at, 1, 10) AS date, COUNT(*) AS n FROM users")) {
        const [since] = args;
        const byDay = new Map();
        for (const u of usersById.values()) {
          const d = u.created_at.slice(0, 10);
          if (d >= since) byDay.set(d, (byDay.get(d) || 0) + 1);
        }
        return [...byDay.entries()].sort().map(([date, n]) => ({ date, n }));
      }
      if (q.startsWith("SELECT date, SUM(CASE WHEN kind = 'gym'")) {
        const [since] = args;
        const byDay = new Map();
        for (const r of visitRows()) {
          if (r.date < since) continue;
          const e = byDay.get(r.date) || { date: r.date, gym: 0, activity: 0 };
          e[r.kind] += 1;
          byDay.set(r.date, e);
        }
        return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
      }
      if (q.startsWith("SELECT date, COUNT(DISTINCT user_id) AS users")) {
        const [since] = args;
        const byDay = new Map();
        for (const r of activePairs()) {
          if (r.date < since) continue;
          if (!byDay.has(r.date)) byDay.set(r.date, new Set());
          byDay.get(r.date).add(r.user_id);
        }
        return [...byDay.entries()].sort().map(([date, s]) => ({ date, users: s.size }));
      }
      if (q.startsWith("SELECT (SELECT COUNT(*) FROM users) AS signed_up")) {
        return [{
          signed_up: usersById.size,
          has_plan: plans.size,
          logged_visit: new Set(visitRows().map((r) => r.user_id)).size,
          logged_set: new Set([...sets.values()].map((s) => s.user_id)).size,
        }];
      }
      if (q.startsWith("SELECT name, COUNT(*) AS n FROM plans GROUP BY name")) {
        const byName = new Map();
        for (const p of plans.values()) byName.set(p.name, (byName.get(p.name) || 0) + 1);
        return [...byName.entries()]
          .map(([name, n]) => ({ name, n }))
          .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
      }
      if (q.startsWith("SELECT u.email AS email")) {
        const lastActive = (uid) => {
          const dates = [
            ...visitRows().filter((r) => r.user_id === uid).map((r) => r.date),
            ...[...sets.values()].filter((s) => s.user_id === uid).map((s) => s.date),
          ];
          return dates.length ? dates.sort().at(-1) : null;
        };
        return [...usersById.values()]
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, 20)
          .map((u) => ({
            email: u.email,
            joined: u.created_at,
            plan_name: plans.get(u.id)?.name ?? null,
            last_active: lastActive(u.id),
          }));
      }
      // --- feedback queue (worker.js feedback handlers) ---
      if (q.startsWith("SELECT id FROM feedback")) {
        if (noFeedback) throw new Error("no such table: feedback");
        return [...feedback.values()].slice(0, 1).map((r) => ({ id: r.id }));
      }
      if (q.startsWith("SELECT COUNT(*) AS n FROM feedback")) {
        if (noFeedback) throw new Error("no such table: feedback");
        const [uid, since] = args;
        return [{ n: [...feedback.values()].filter((r) => r.user_id === uid && r.created_at > since).length }];
      }
      if (q.startsWith("SELECT id, email, category, message, status, created_at FROM feedback")) {
        if (noFeedback) throw new Error("no such table: feedback");
        return [...feedback.values()]
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, 200)
          .map(({ id, email, category, message, status, created_at }) =>
            ({ id, email, category, message, status, created_at }));
      }
      throw new Error("fakeD1: unhandled SELECT: " + q);
    }

    function mutate() {
      if (q.startsWith("DELETE FROM login_tokens")) {
        const [email, now] = args;
        let n = 0;
        for (let i = tokens.length - 1; i >= 0; i--) {
          if (tokens[i].email === email && (tokens[i].used === 1 || tokens[i].expires_at <= now)) {
            tokens.splice(i, 1);
            n++;
          }
        }
        return n;
      }
      if (q.startsWith("INSERT INTO login_tokens")) {
        const [email, token_hash, expires_at, created_at] = args;
        tokens.push({ email, token_hash, expires_at, used: 0, created_at });
        return 1;
      }
      if (q.startsWith("UPDATE login_tokens SET used = 1")) {
        const t = tokens.find((x) => x.token_hash === args[0]);
        if (t) t.used = 1;
        return t ? 1 : 0;
      }
      if (q.startsWith("INSERT INTO users")) {
        const [id, email, created_at] = args;
        const row = { id, email, created_at };
        usersByEmail.set(email, row);
        usersById.set(id, row);
        return 1;
      }
      if (q.startsWith("INSERT INTO sessions")) {
        const [token_hash, user_id, expires_at, created_at] = args;
        sessions.set(token_hash, { user_id, expires_at, created_at });
        return 1;
      }
      if (q.startsWith("UPDATE sessions SET expires_at")) {
        const [expires_at, token_hash] = args;
        const row = sessions.get(token_hash);
        if (row) row.expires_at = expires_at;
        return row ? 1 : 0;
      }
      if (q.startsWith("DELETE FROM sessions")) {
        return sessions.delete(args[0]) ? 1 : 0;
      }
      if (q.startsWith("INSERT INTO plans")) {
        const [user_id, name, data_json, updated_at] = args;
        plans.set(user_id, { name, data_json, updated_at });
        return 1;
      }
      if (q.startsWith("INSERT INTO split_plans") || q.startsWith("INSERT OR IGNORE INTO split_plans")) {
        if (legacy) throw new Error("no such table: split_plans");
        const [user_id, slot, name, data_json, updated_at] = args;
        const k = `${user_id}|${slot}`;
        if (q.startsWith("INSERT OR IGNORE") && splitPlans.has(k)) return 0;
        splitPlans.set(k, { slot, name, data_json, updated_at });
        return 1;
      }
      if (q.startsWith("UPDATE users SET active_slot")) {
        if (legacy) throw new Error("no such column: active_slot");
        const [slot, id] = args;
        const u = usersById.get(id);
        if (u) u.active_slot = slot;
        return u ? 1 : 0;
      }
      if (q.startsWith("INSERT OR IGNORE INTO visits")) {
        const [user_id, date, kind] = args;
        const k = `${user_id}|${date}|${kind}`;
        if (visits.has(k)) return 0;
        visits.add(k);
        return 1;
      }
      if (q.startsWith("DELETE FROM visits")) {
        const [user_id, date, kind] = args;
        return visits.delete(`${user_id}|${date}|${kind}`) ? 1 : 0;
      }
      if (q.startsWith("INSERT INTO body_weights")) {
        const [user_id, date, weight_lb, updated_at] = args;
        bodyWeights.set(`${user_id}|${date}`, { user_id, date, weight_lb, updated_at });
        return 1;
      }
      if (q.startsWith("DELETE FROM body_weights")) {
        const [user_id, date] = args;
        return bodyWeights.delete(`${user_id}|${date}`) ? 1 : 0;
      }
      if (q.startsWith("INSERT INTO sets")) {
        const [user_id, date, day_key, exercise, set_no, weight, reps, done, updated_at] = args;
        const k = `${user_id}|${date}|${day_key}|${exercise}|${set_no}`;
        sets.set(k, { user_id, date, day_key, exercise, set_no, weight, reps, done, updated_at });
        return 1;
      }
      if (q.startsWith("DELETE FROM sets")) {
        const [user_id, date, day_key, exercise, set_no] = args;
        return sets.delete(`${user_id}|${date}|${day_key}|${exercise}|${set_no}`) ? 1 : 0;
      }
      if (q.startsWith("INSERT INTO feedback")) {
        if (noFeedback) throw new Error("no such table: feedback");
        const [id, user_id, email, category, message, created_at] = args;
        feedback.set(id, { id, user_id, email, category, message, status: "new", created_at });
        return 1;
      }
      if (q.startsWith("UPDATE feedback SET status")) {
        if (noFeedback) throw new Error("no such table: feedback");
        const [status, id] = args;
        const row = feedback.get(id);
        if (row) row.status = status;
        return row ? 1 : 0;
      }
      throw new Error("fakeD1: unhandled mutation: " + q);
    }

    return { first, all, run };
  }

  return {
    prepare: (sql) => ({
      bind: (...args) => exec(sql, args),
      // D1 allows running a prepared statement with no binds.
      first: () => exec(sql, []).first(),
      all: () => exec(sql, []).all(),
      run: () => exec(sql, []).run(),
    }),
    _sessions: sessions,
  };
}
