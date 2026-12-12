-- Migration 2026-12-12: activity days + body-weight log.
-- Run ONCE against the live D1 database before deploying the matching
-- Worker/frontend (visits gain `kind`; new `body_weights` table):
--   npx wrangler d1 execute workout-tracker --remote --file=docs/migration-2026-12-12.sql
-- Existing visit rows are preserved and become kind='gym'.
-- Safe to re-run only before the new Worker is live; the visits rebuild
-- below assumes the old (user_id, date) primary key.

CREATE TABLE visits_new (
  user_id    TEXT NOT NULL REFERENCES users(id),
  date       TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'gym' CHECK (kind IN ('gym', 'activity')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date, kind)
);

INSERT INTO visits_new (user_id, date, kind, created_at)
  SELECT user_id, date, 'gym', created_at FROM visits;

DROP TABLE visits;
ALTER TABLE visits_new RENAME TO visits;

CREATE TABLE IF NOT EXISTS body_weights (
  user_id    TEXT NOT NULL REFERENCES users(id),
  date       TEXT NOT NULL,
  weight_lb  REAL NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);
