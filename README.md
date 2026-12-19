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
  starter plans, each with demos, form cues, step-by-step How-to advice,
  and beginner starting-weight
  hints. Flip between splits with the toggle up top — each split keeps
  its own saved plan, so a busy-week 3-day never overwrites your 5-day.
  Using just one split is fine; the others wait as defaults.
- **Just open the app on gym days.** It opens on your next workout day
  automatically — the day after your last logged session, wrapping back
  to Day 1 — and opening a workout day logs your visit. Changed your
  mind? Undo it within 6 seconds.
- **Tick exercises, detail optional.** One weight box and one big tick per
  exercise; tap "sets" on a card for per-set logging. It feeds your
  personal records, streak, and charts.
  Weights in lb or kg — your choice, remembered on your device.
- **Rest timer built in.** Tap the rest pill (or tick the exercise done) and
  the countdown beeps and buzzes when it's time for the next set.
- **Progress, all in one place.** Tap the floating ball (drag it out of
  the way while you scroll; tap it again on Progress to jump back):
  streak and active-day counts, a month
  calendar you tap to mark days gym, activity (run, sport, hike), or
  clear, sessions-per-week bars, per-lift charts, and a body-weight
  trend. Activity days keep your streak alive.
- **Copy for coach.** One tap copies a plain-text summary of your plan,
  recent training, lift progress, and body weight — paste it to a coach
  or any AI for feedback.
- **Make the plan yours.** Edit the plan right in the app: add or remove
  exercises, change sets, reps, and rest, add an alternate version of a
  movement (like the smith machine) inside the same card. You preview it
  exactly as it'll look in the tracker before you save.
- **Bring your own plan.** At the top of Edit my plan, copy the AI prompt
  into ChatGPT, Claude, or any AI with your plan, then paste back the JSON
  it gives you. You preview it before anything is saved. The same screen
  lets you edit any of your 5/4/3/2-day splits (or reset one to its
  default starter), or build by hand — your logged history stays
  either way.
- **Ask for what you want.** Tap the **⚙ gear** up top, then
  **Feedback**, to request a feature or report a bug — it lands in a
  queue that's actually read and triaged.
- **Settings behind the gear.** Text size (S squeezes the whole day
  onto one screen, L makes everything bigger), lb/kg, feedback, plan
  editing, and sign out — all in one place, remembered on your device.
- **See the muscles.** Each exercise shows a simple diagram of the
  muscles it trains, plus a video demo thumbnail you tap to play.

## Coming soon

- A plain-text way to paste in a plan.
- AI-drafted plans from a short description of what you want.

## For the technical details

Design decisions, architecture, and developer setup live in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The API, database schema,
and deploy steps are in [docs/](docs/).
