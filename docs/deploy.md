# Deploy — one-time setup

Everything below is done once by the account owner (Devam) in his own
Cloudflare account. No Cloudflare resource exists yet; this repo is code
only. Estimated time: 20–30 minutes.

## Prerequisites

- A Cloudflare account (sign in with a personal Google account).
- `node` ≥ 22 and `npm`. Install Wrangler once: `npm install -g wrangler`
  (or use `npx wrangler` from this repo).
- A Resend account for magic-link emails (free tier: 100 emails/day,
  3,000/month as of writing — verify current limits before launch).
  Alternative: MailChannels (Cloudflare's email integration, no separate
  account; see the note at the end).

## 1. Create the D1 database

```bash
cd workout-tracker
wrangler d1 create workout-tracker
```

Copy the `database_id` from the output into `worker/wrangler.toml`
(replacing `REPLACE_WITH_D1_DATABASE_ID`).

## 2. Apply the schema

```bash
wrangler d1 execute workout-tracker --file=worker/schema.sql
```

This creates the tables `users`, `login_tokens`, `sessions`, `plans`,
`visits`, `sets`. (The HLD lists 5 tables; `sessions` is a deliberate
addition — the server stores the session token hash + `user_id` + expiry
so sessions are revocable server-side.)

Verify:

```bash
wrangler d1 execute workout-tracker --command="SELECT name FROM sqlite_master WHERE type='table';"
```

## 3. Deploy the Worker + frontend

```bash
wrangler deploy
```

`wrangler.toml` serves `web/` as Static Assets from the same Worker, so
one deploy ships the whole app. The Worker name is `workout-tracker`;
the URL will be `https://workout-tracker.<your-subdomain>.workers.dev`
(or attach a custom domain in the Cloudflare dashboard).

## 4. Set the email secrets

Primary provider is Brevo: its free tier sends 300 emails/day to any
recipient from a single verified sender address, no domain required.
Create a free Brevo account, verify your sender email under
Settings -> Senders, Domains, IPs -> Senders, and create an API key
under SMTP & API -> API keys. Then:

```bash
wrangler secret put BREVO_API_KEY
wrangler secret put MAIL_FROM   # the verified sender, e.g. "Workout Tracker <you@gmail.com>"
```

Resend is the fallback if `BREVO_API_KEY` is unset: set `RESEND_API_KEY`
instead (free tier needs a verified domain to email anyone other than
the account owner).
The link is `https://<your-app>/api/auth/verify?token=<token>` and expires
after 15 minutes; tokens are single-use.

## 4b. Set the admin allowlist secret

The in-app Admin screen and `GET /api/admin/stats` are gated by an
`ADMIN_EMAILS` allowlist. This repo is public, so the addresses are
never committed — they live only in a Worker secret:

```bash
wrangler secret put ADMIN_EMAILS   # comma-separated, e.g. "you@example.com,other@example.com"
```

Unset = no admins (fail closed: `is_admin` is false for everyone and
the stats endpoint returns 403). After setting it, sign in with an
allowlisted email and an **Admin** button appears in the header.

## 5. Smoke-test the live app

1. Open the app URL → the sign-in screen should show.
2. Enter your email → you should receive a magic link within a minute.
3. Click the link → the tracker should open with the starter plan
   (the setup screen offers "Use the 5-day starter plan").
4. Open Day 1 → a visit is auto-logged ("Visit logged for today / Undo").
5. Log a set → reload → the set and the streak are still there.
6. Log in as a second email (or in a private window) → empty plan and
   no visits: isolation confirmed.

## Local development

```bash
npm test            # 36 tests: API end-to-end (fake D1), validator parity, formatting
npx wrangler dev    # local Worker + D1; magic links are printed to the console
                    # (ENVIRONMENT=dev, no RESEND_API_KEY) instead of emailed
```

To serve only the static frontend (no API — the app shows the "couldn't
reach the server" banner, which is expected):

```bash
cd web && python3 -m http.server 8000
```

## MailChannels alternative (no Resend account)

Cloudflare Workers can send email via MailChannels without a separate
account: bind the `send_email` binding in `wrangler.toml` and replace the
Resend `fetch` in `worker/worker.js` (`sendMagicLinkEmail`) with the
MailChannels `EmailMessage` API. This is documented, not implemented —
Resend is the default because its API is a single HTTP call and its free
tier is enough for a small tracker. If you switch, keep the same
`sendMagicLinkEmail(email, link)` signature so nothing else changes.

## Database migrations

Migrations live in `docs/migration-*.sql` and are applied manually against
the live D1 database (CI does not run them):

```bash
npx wrangler d1 execute workout-tracker --remote --file=docs/migration-2026-12-12-split-slots.sql
```

- `migration-2026-12-12.sql` — activity days + body-weight log (applied).
- `migration-2026-12-12-split-slots.sql` — saved plan per day-split slot
  (5/4/3/2): creates `split_plans`, adds `users.active_slot`, backfills
  each user's current plan into its slot. **Apply right after deploying
  the matching Worker.** The Worker feature-detects the new table/column
  and falls back to legacy single-plan behavior until the migration
  lands, so the brief window is safe; toggling splits just isn't
  persistent per slot until then. The legacy `plans` table is kept as a
  mirror of the active slot.
- `migration-2026-12-12-feedback.sql` — feedback / feature-request
  queue: creates the `feedback` table. **Apply right after deploying
  the matching Worker.** The Worker feature-detects the table and
  degrades cleanly until the migration lands (submissions return 503
  `feedback_unavailable`, the admin queue reads empty).
- Rollback (feedback): redeploy the previous Worker; the `feedback`
  table can be left in place or dropped later.
- Rollback (split slots): redeploy the previous Worker — it reads the
  `plans` mirror, which is kept current on every save and slot switch.
  `split_plans` and `users.active_slot` can be left in place.
