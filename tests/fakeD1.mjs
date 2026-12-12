// fakeD1.mjs — minimal in-memory stand-in for Cloudflare D1, implementing
// exactly the SQL shapes worker.js uses. Used by tests/api.test.mjs only;
// never shipped to production.
export function createFakeD1() {
  const usersByEmail = new Map(); // email -> {id, email, created_at}
  const usersById = new Map();
  const tokens = []; // {email, token_hash, expires_at, used, created_at}
  const sessions = new Map(); // token_hash -> {user_id, expires_at, created_at}
  const plans = new Map(); // user_id -> {name, data_json, updated_at}
  const visits = new Set(); // `${user_id}|${date}|${kind}`
  const bodyWeights = new Map(); // `${user_id}|${date}` -> row
  const sets = new Map(); // `${user_id}|${date}|${day_key}|${exercise}|${set_no}` -> row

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
      if (q.startsWith("SELECT exercise, weight, reps, date FROM sets")) {
        const [uid] = args;
        return [...sets.values()]
          .filter((s) => s.user_id === uid && s.weight !== null && s.weight !== undefined)
          .sort((a, b) => b.weight - a.weight)
          .map(({ exercise, weight, reps, date }) => ({ exercise, weight, reps, date }));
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
      throw new Error("fakeD1: unhandled mutation: " + q);
    }

    return { first, all, run };
  }

  return { prepare: (sql) => ({ bind: (...args) => exec(sql, args) }), _sessions: sessions };
}
