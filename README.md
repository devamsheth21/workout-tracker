# Workout Tracker

Track your workouts with your own plan. Sign in with your email — no
password, no account to remember — and get a 5-day starter plan you can
make your own.

**Status:** live at https://tracker.devamsheth.workers.dev
(sign-in emails are being set up).

## What you can do

- **Sign in with a magic link.** Enter your email, tap the link we send
  you, and you're in. No password to create or forget.
- **Follow a plan.** You start with a 5-day starter plan: push, legs,
  cardio, pull, legs. Your progress, visits, and sets are yours alone —
  nobody else sees them.
- **Just open the app on gym days.** Opening a workout day logs your
  visit automatically. Changed your mind? Undo it within 6 seconds.
- **Log sets when you want.** Set logging is optional. Log a set when you
  feel like it and it feeds your personal records, streak, and heatmap.
- **Make the plan yours.** Edit the plan right in the app: add or remove
  exercises, change sets, reps, and rest. You preview it exactly as it'll
  look in the tracker before you save.
- **Bring your own plan.** Paste in a plan as JSON if you'd rather start
  from your own.
- **See the muscles.** Each exercise shows a simple diagram of the
  muscles it trains.

## Coming soon

- A plain-text way to paste in a plan.
- AI-drafted plans from a short description of what you want.

## For the technical details

Design decisions, architecture, and developer setup live in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The API, database schema,
and deploy steps are in [docs/](docs/).
