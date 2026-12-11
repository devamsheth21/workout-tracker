# Workout Tracker

A multi-user workout tracker: log in with a magic link, get a plan, track
visits and sets. Built from Devam's personal tracker
([devamsheth21/workout](https://github.com/devamsheth21/workout)) and
generalized so anyone can use it with their own plan.

**Status: code-ready, not deployed.** No Cloudflare account, database, or
live URL exists yet — see [Deploy](docs/deploy.md) for the one-time setup
the account owner runs.

## What it is

- **P0 — public tracker:** Cloudflare Pages frontend + Worker API + one
  shared D1 database. Same interface as the personal tracker. Email
  magic-link login (single-use tokens, 15-minute expiry, 30-day session
  cookie). New users start from the 5-day starter plan (Devam's current
  plan, converted to the v1 schema). Hybrid tracking: opening a workout
  day auto-logs a visit (idempotent, 6-second Undo toast); per-set logging
  stays optional and feeds PRs/streak/heatmap.
- **P1 — bring your own plan:** a guided form/builder (start from the
  starter plan and edit in place — add/remove/reorder exercises and days,
  sets, reps or duration, rest, mode, demo URL, cue) plus a hidden JSON
  import for power users. Save goes validate → preview (rendered exactly
  as the tracker will show it) → confirm. Server-side validation rejects
  the whole plan on any error; the current plan is kept until the new one
  is confirmed.

Not built (by design): AI plan drafting (Phase 3) and the plain-text plan
parser (P2).

## Structure

```
web/                  Static frontend (served as Worker Static Assets)
  index.html          Login / setup / tracker / editor / preview views
  styles.css          Dark theme matching the personal tracker
  starter-plan.json   The 5-day starter plan (v1 schema)
  js/app.js           Auth, tracker, editor, import, preview
  js/validate.js      Client-side copy of the plan validator (inline feedback)
  js/planfmt.js       Muscle mapping, sets/reps/rest formatting
  assets/muscles/     Vendored muscle diagrams, one per muscle group
worker/               Cloudflare Worker (ES module, no build step)
  worker.js           Auth + plan/visits/sets/stats API, all queries filtered by user_id
  validatePlan.js     Server-side plan validator (source of truth)
  schema.sql          D1 schema (6 tables)
  wrangler.toml       Worker + Static Assets + D1 binding
docs/                 schema.md, api.md, deploy.md, starter-plan.md
tests/                API end-to-end (fake D1), validator parity, formatting
```

## Key decisions

- **One shared D1 database, per-user rows.** Every row is tagged with
  `user_id`, derived server-side from the session cookie; the browser never
  claims an identity. Isolation is covered by an automated test (user B
  cannot see user A's plan, visits, or sets).
- **Six tables, not five.** The HLD lists five; `sessions` is added so the
  server stores the session token hash + `user_id` + expiry and sessions
  are revocable server-side (logout deletes the row).
- **Magic links via Resend** (free tier). `RESEND_API_KEY` + `MAIL_FROM`
  are Worker secrets — no keys in the repo. MailChannels is documented in
  `docs/deploy.md` as the no-extra-account alternative.
- **Muscle diagrams are vendored, freely licensed images** — OpenStax
  anatomy plates (CC BY 4.0), two Chrizz diagrams (CC BY-SA 3.0), one
  Gray's Anatomy plate (public domain). One image per muscle group, mapped
  from each exercise's `target` field. Nothing is generated or hotlinked.
  Full attribution: `web/assets/muscles/ATTRIBUTION.md`.
- **Starter-plan conversion judgement calls** (plank as 50s, interval
  cardio as 8 × 180s, push-ups as 8–12 reps with to-failure in the cue,
  glute bridge as total weight): documented in `docs/starter-plan.md`.
- **Strict validation, preview gate.** Unknown fields rejected, per-field
  errors (`days[0].exercises[2].reps_max: must be >= reps_min`), whole-plan
  rejection, preview-before-confirm. The client validator mirrors the
  server one; parity is tested on 27 cases.

## Develop

```bash
npm test            # 36 tests (node --test)
npx wrangler dev    # local Worker + D1; magic links print to the console
```

## Deploy

See [docs/deploy.md](docs/deploy.md): create the D1 database, apply
`worker/schema.sql`, fill in `database_id`, `wrangler deploy`, set the
`RESEND_API_KEY` / `MAIL_FROM` secrets, smoke-test.
