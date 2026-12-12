# Workout Tracker

Track your workouts with your own plan. Sign in with your email — no
password, no account to remember — and get a 5-day starter plan you can
make your own.

**Status:** live at https://tracker.devamsheth.workers.dev
(sign-in emails are being set up).

## What you can do

- **Sign in with a magic link.** Enter your email, tap the link we send
  you, and you're in. No password to create or forget, and you stay
  signed in on your phone until you sign out.
- **Pick a split that fits your week.** 5-day, 4-day, 3-day, or 2-day
  starter plans, each with demos, form cues, and beginner starting-weight
  hints. Switch splits any time; your logged progress stays yours alone.
- **Just open the app on gym days.** Opening a workout day logs your
  visit automatically. Changed your mind? Undo it within 6 seconds.
- **Log sets when you want.** Set logging is optional. Log a set when you
  feel like it and it feeds your personal records, streak, and charts.
  Weights in lb or kg — your choice, remembered on your device.
- **Rest timer built in.** Tap the rest pill (or tick a set done) and
  the countdown beeps and buzzes when it's time for the next set.
- **Activity calendar.** The Activity button at the bottom opens a month
  calendar: tap any day to mark it gym, activity (run, sport, hike), or
  clear it. Activity days keep your streak alive.
- **See your progress.** Streak, active days this week and month, a
  consistency heatmap, per-lift charts, and a body-weight trend.
- **Copy for coach.** One tap copies a plain-text summary of your plan,
  recent training, lift progress, and body weight — paste it to a coach
  or any AI for feedback.
- **Make the plan yours.** Edit the plan right in the app: add or remove
  exercises, change sets, reps, and rest, add an alternate version of a
  movement (like the smith machine) inside the same card. You preview it
  exactly as it'll look in the tracker before you save.
- **Bring your own plan.** Paste in a plan as JSON if you'd rather start
  from your own.
- **See the muscles.** Each exercise shows a simple diagram of the
  muscles it trains, plus a video demo thumbnail you tap to play.

## Coming soon

- A plain-text way to paste in a plan.
- AI-drafted plans from a short description of what you want.

## For the technical details

Design decisions, architecture, and developer setup live in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The API, database schema,
and deploy steps are in [docs/](docs/).
