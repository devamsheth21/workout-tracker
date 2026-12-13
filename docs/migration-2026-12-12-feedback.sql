-- Migration 2026-12-12 (feedback queue): user feedback / feature requests.
-- Run ONCE against the live D1 database right after deploying the matching
-- Worker (the Worker feature-detects the table and degrades cleanly until
-- this is applied: submissions return 503 feedback_unavailable and the
-- admin queue reads empty, so order is forgiving):
--   npx wrangler d1 execute workout-tracker --remote --file=docs/migration-2026-12-12-feedback.sql
--
-- What it does: creates the feedback table. One row per submission;
-- email is a snapshot of the submitter's account email at submit time so
-- the admin queue stays readable even if accounts change. status is the
-- triage state: new -> done | dismissed (and back to new to reopen).
--
-- Re-running: idempotent (CREATE TABLE / INDEX IF NOT EXISTS).
--
-- Rollback: no existing data is touched. To roll back, redeploy the
-- previous Worker; the feedback table can simply be left in place, or
-- dropped later with:
--   DROP TABLE feedback;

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
