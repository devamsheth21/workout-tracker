-- workout-tracker D1 schema
-- Apply once after creating the database:
--   wrangler d1 execute workout-tracker --file=worker/schema.sql
-- (or: npx wrangler d1 execute workout-tracker --file=worker/schema.sql)
--
-- Design: one shared database, every row tagged with user_id. The server
-- derives user_id from the login cookie on every request and filters ALL
-- queries by it; the browser never claims an identity.
--
-- Note: the HLD lists 5 tables. A 6th table, `sessions`, is added here on
-- purpose: the brief requires the server to store the session token hash +
-- user_id + expiry (revocable server-side sessions), which needs a table.

CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY, -- crypto-random id, never the email
  email       TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL,    -- ISO 8601 UTC
  active_slot TEXT              -- live day-split slot: '5' | '4' | '3' | '2'
);

CREATE TABLE IF NOT EXISTS login_tokens (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  email      TEXT NOT NULL,
  token_hash TEXT NOT NULL,     -- SHA-256 hex of the raw magic-link token
  expires_at TEXT NOT NULL,     -- ISO 8601 UTC (15 minutes after issue)
  used       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_tokens_hash ON login_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_login_tokens_email ON login_tokens(email, created_at);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,  -- SHA-256 hex of the raw session token
  user_id    TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,     -- ISO 8601 UTC (30 days after login)
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Legacy single plan, kept as a mirror of the user's active split slot
-- (admin stats + rollback read it). The plan is one opaque data_json blob
-- validated against the v1 schema (docs/schema.md) before every save.
CREATE TABLE IF NOT EXISTS plans (
  user_id    TEXT PRIMARY KEY REFERENCES users(id),
  name       TEXT NOT NULL,
  data_json  TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Hybrid tracking: one row per user per day per kind. Opening a workout
-- day auto-logs a 'gym' visit (idempotent); the 6-second Undo deletes the
-- row. 'activity' rows are non-gym active days (run, sport, hike) logged
-- from the calendar; both kinds can coexist on the same date.
CREATE TABLE IF NOT EXISTS visits (
  user_id    TEXT NOT NULL REFERENCES users(id),
  date       TEXT NOT NULL,     -- YYYY-MM-DD in the user's local timezone
  kind       TEXT NOT NULL DEFAULT 'gym' CHECK (kind IN ('gym', 'activity')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date, kind)
);

-- Body-weight log: one entry per user per day, stored in lb (the UI
-- converts when the user prefers kg). Logging again replaces the day.
CREATE TABLE IF NOT EXISTS body_weights (
  user_id    TEXT NOT NULL REFERENCES users(id),
  date       TEXT NOT NULL,     -- YYYY-MM-DD in the user's local timezone
  weight_lb  REAL NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);

-- Per-set log. Optional logging only (charts/PRs); visits drive
-- streak/heatmap. UNIQUE(user_id, date, day_key, exercise, set_no)
-- makes each set idempotent; an "undo" retract deletes the row.
CREATE TABLE IF NOT EXISTS sets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL REFERENCES users(id),
  date       TEXT NOT NULL,     -- YYYY-MM-DD in the user's local timezone
  day_key    TEXT NOT NULL,     -- e.g. d1..d5
  exercise   TEXT NOT NULL,
  set_no     INTEGER NOT NULL,
  weight     REAL,              -- lb; NULL for bodyweight moves
  reps       INTEGER,
  done       INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, date, day_key, exercise, set_no)
);
CREATE INDEX IF NOT EXISTS idx_sets_user_ex ON sets(user_id, exercise, date);

-- One saved plan per day-split slot (5/4/3/2). Untouched slots have no row;
-- the client seeds them from the default templates on first switch.
CREATE TABLE IF NOT EXISTS split_plans (
  user_id    TEXT NOT NULL REFERENCES users(id),
  slot       TEXT NOT NULL CHECK (slot IN ('5', '4', '3', '2')),
  name       TEXT NOT NULL,
  data_json  TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, slot)
);

-- Feedback / feature-request queue. Email is a snapshot at submit time;
-- status is triage state (new -> done | dismissed, reopen back to new).
CREATE TABLE IF NOT EXISTS feedback (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  email      TEXT NOT NULL,
  category   TEXT NOT NULL CHECK (category IN ('feature', 'bug', 'other')),
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'done', 'dismissed')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_user_created ON feedback(user_id, created_at);
