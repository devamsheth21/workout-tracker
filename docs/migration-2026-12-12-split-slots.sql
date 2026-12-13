-- Migration 2026-12-12 (split slots): saved plan per day-split (5/4/3/2).
-- Run ONCE against the live D1 database right after deploying the matching
-- Worker (the Worker feature-detects these objects and falls back to the
-- legacy single-plan behavior until this is applied, so order is forgiving):
--   npx wrangler d1 execute workout-tracker --remote --file=docs/migration-2026-12-12-split-slots.sql
--
-- What it does:
--   1. Creates split_plans (one saved plan per user per slot).
--   2. Adds users.active_slot (which split is live).
--   3. Backfills each existing user's current plan into its slot (matched
--      by template name, custom plans land in the 5-day slot) and marks
--      that slot active. The legacy `plans` table is left untouched and
--      kept as a mirror of the active slot by the Worker.
--
-- Re-running: the CREATE/INSERT steps are idempotent, but the ALTER TABLE
-- will error with "duplicate column name" on a second run — that error is
-- harmless; the rest has already been applied.
--
-- Rollback: no data is destroyed. To roll back, redeploy the previous
-- Worker; it reads the legacy `plans` mirror (kept current on every save
-- and slot switch). split_plans/users.active_slot can simply be left in
-- place, or dropped later with:
--   DROP TABLE split_plans;  -- and ignore users.active_slot

CREATE TABLE IF NOT EXISTS split_plans (
  user_id    TEXT NOT NULL REFERENCES users(id),
  slot       TEXT NOT NULL CHECK (slot IN ('5', '4', '3', '2')),
  name       TEXT NOT NULL,
  data_json  TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, slot)
);

ALTER TABLE users ADD COLUMN active_slot TEXT;

INSERT OR IGNORE INTO split_plans (user_id, slot, name, data_json, updated_at)
  SELECT user_id,
         CASE name
           WHEN '5-Day Split' THEN '5'
           WHEN '4-Day Split' THEN '4'
           WHEN '3-Day Split' THEN '3'
           WHEN '2-Day Split' THEN '2'
           ELSE '5'
         END,
         name, data_json, updated_at
  FROM plans;

UPDATE users
SET active_slot = COALESCE(
  (SELECT CASE p.name
            WHEN '5-Day Split' THEN '5'
            WHEN '4-Day Split' THEN '4'
            WHEN '3-Day Split' THEN '3'
            WHEN '2-Day Split' THEN '2'
            ELSE '5'
          END
   FROM plans p WHERE p.user_id = users.id),
  '5'
)
WHERE active_slot IS NULL;
