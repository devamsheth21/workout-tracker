# API reference

Base URL: the deployed Worker (same origin as the Pages site — the frontend
calls relative `/api/*` paths). All responses are JSON with an `ok` field:
`{ "ok": true, ... }` on success, `{ "ok": false, "error": "<code>" }` on
failure.

## Auth

| Endpoint | Method | Body / query | Success | Notes |
| --- | --- | --- | --- | --- |
| `/api/auth/request-link` | POST | `{ "email": "a@b.com" }` | 200 `{ ok: true }` | Sends a magic link by email. Rate-limited: 5 requests per email per hour (429 `rate_limited`). Single-use token, 15-minute expiry. In dev mode with no email provider configured, returns `{ ok: true, devLink }` and logs the link — dev only, never production. |
| `/api/auth/verify` | GET | `?token=<token>` | 302 redirect to `/` with `Set-Cookie: session=…` | Marks the token used, creates the user on first login, creates a sliding 90-day session (renewed on activity). Reused/expired/bad token → 400 `bad_token`. |
| `/api/auth/me` | GET | — | 200 `{ ok: true, email, is_admin }` | 401 when not logged in. `is_admin` is true when the email is on the `ADMIN_EMAILS` allowlist. |
| `/api/auth/logout` | POST | — | 200 `{ ok: true }` | Deletes the server-side session and clears the cookie. |

Session cookie: `session=<token>; HttpOnly; Secure (https only);
SameSite=Lax; Path=/; Max-Age=7776000` (90 days, sliding: renewed on activity past half-life, so active users stay signed in until logout). The server stores only the
SHA-256 hash of the token plus `user_id` and expiry. **Every request derives
`user_id` from the cookie; the browser never claims an identity, and every
query is filtered by that `user_id`.**

## Plans

| Endpoint | Method | Body | Success | Notes |
| --- | --- | --- | --- | --- |
| `/api/me/plan` | GET | optional `?slot=5\|4\|3\|2` | 200 `{ ok: true, plan: <plan> \| null, name, updated_at, slot, active_slot, slots: [{slot, name, has_plan}] }` | The active split's plan (or the `?slot=` split's, without switching). Each account has four slots (5/4/3/2-day), one saved plan each; untouched slots return `plan: null` and are seeded from the default template by the client on first switch. |
| `/api/me/plan` | POST | `{ "plan": <plan>, "slot": "5"?, "dry_run": true? }` | 200 `{ ok: true, valid: true }` for dry_run; `{ ok: true, slot, active_slot }` on save | Validates server-side against the v1 schema (`docs/schema.md`). Invalid → 400 `{ ok: false, error: "plan_invalid", errors: [{ path, message }] }`. The whole plan is rejected on any error; nothing is partially saved; the current plan stays until the new one validates **and** the user confirms the preview. | Saves into `slot` (default: the active split; a first-ever save lands in the slot its template name belongs to) and makes it active.
| `/api/me/plan/active` | POST | `{ "slot": "5"\|"4"\|"3"\|"2" }` | 200 `{ ok: true, slot, active_slot, plan: <plan> \| null, name, slots }` | Switch the active split. `plan: null` means the slot is untouched — the client seeds the default template and POSTs it to `/api/me/plan`. Invalid slot → 400 `invalid_slot`. Sets/visits history is shared across splits. |

## Visits (hybrid tracking)

| Endpoint | Method | Body / query | Success | Notes |
| --- | --- | --- | --- | --- |
| `/api/me/visits` | GET | `?from=YYYY-MM-DD&to=YYYY-MM-DD` | 200 `{ ok: true, visits: [{ date, kind }, …] }` | Active days in range. `kind` is `"gym"` (opened a workout day) or `"activity"` (non-gym active day from the calendar). Both kinds can exist on one date. |
| `/api/me/visits` | POST | `{ "date": "YYYY-MM-DD", "kind": "gym" \| "activity" }` | 200 `{ ok: true, date, kind, logged: true }` | `kind` defaults to `"gym"`. Idempotent per kind (`INSERT OR IGNORE`). Bad kind → 400 `invalid_kind`. |
| `/api/me/visits` | DELETE | `?date=YYYY-MM-DD&kind=gym\|activity` | 200 `{ ok: true, deleted: n }` | `kind` defaults to `"gym"`. The Undo action and calendar clear. |

## Sets (optional per-set logging)

| Endpoint | Method | Body / query | Success | Notes |
| --- | --- | --- | --- | --- |
| `/api/me/sets` | GET | `?date=YYYY-MM-DD` or `?exercise=<name>` | 200 `{ ok: true, sets: […] }` | All sets for a day, or the history of one exercise (latest 100). |
| `/api/me/sets` | POST | `{ "date", "day_key", "exercise", "set_no", "weight": lb \| null, "reps": n \| null, "done": 0/1 }` | 200 `{ ok: true }` | Upsert by (`user_id`, `date`, `day_key`, `exercise`, `set_no`). |
| `/api/me/sets` | DELETE | `{ "date", "day_key", "exercise", "set_no" }` | 200 `{ ok: true, deleted: n }` | Retracts one logged set. |

## Body weight

| Endpoint | Method | Body / query | Success | Notes |
| --- | --- | --- | --- | --- |
| `/api/me/body-weight` | GET | `?from=YYYY-MM-DD&to=YYYY-MM-DD` | 200 `{ ok: true, entries: [{ date, weight_lb }, …] }` | Ascending by date. Defaults to the last 365 days. Stored in lb; the UI converts for kg users. |
| `/api/me/body-weight` | POST | `{ "date": "YYYY-MM-DD", "weight_lb": n }` | 200 `{ ok: true, date, weight_lb }` | One entry per day; re-logging a day replaces it. `weight_lb` must be a number in (0, 1500], else 400 `invalid_weight`. |
| `/api/me/body-weight` | DELETE | `?date=YYYY-MM-DD` | 200 `{ ok: true, deleted: n }` | Removes that day's entry. |

## Stats

| Endpoint | Method | Success | Notes |
| --- | --- | --- | --- |
| `/api/me/stats` | GET | 200 `{ ok: true, streak, total_visits, total_activity_days, prs: { "<exercise>": { weight, reps, date } }, recent_done_days: [{ date, day_key }] }` | Streak counts consecutive active days (gym or activity) ending today or yesterday. `total_visits` is gym days only. PRs are the max logged weight per exercise. `recent_done_days` lists the latest days with done sets, newest first; the client uses it to open on the next workout day. |

## Feedback

| Endpoint | Method | Body | Success | Notes |
| --- | --- | --- | --- | --- |
| `/api/me/feedback` | POST | `{ "category": "feature" \| "bug" \| "other", "message": "…" }` | 200 `{ ok: true, id }` | Signed-in users only; the submitter's email is taken from the session, never the body. Message must be 10–1000 chars after trimming (400 `invalid_category` / `message_too_short` / `message_too_long`). Rate-limited to 10 submissions per user per rolling 24h (429 `too_many_requests`). Until the feedback migration is applied, returns 503 `feedback_unavailable` with a "try again shortly" message. |

## Admin (owner only)

| Endpoint | Method | Success | Notes |
| --- | --- | --- | --- |
| `/api/admin/stats` | GET | 200 `{ ok: true, today, totals, new_users, active: { dau, wau, mau }, signups_14d, activity_14d, funnel, plan_split, recent_users }` | Product-wide aggregates for the in-app Admin screen. Requires a session whose email is on the `ADMIN_EMAILS` allowlist (Worker secret, comma-separated, never committed to this public repo; unset = no admins, fail closed). Logged out → 401, non-admin → 403 with no data. "Active" on a day = a visits row OR a sets row that day; DAU/WAU/MAU are unique active users today / last 7 / last 28 days (UTC). `signups_14d` and `activity_14d` are dense 14-day series, oldest first. `recent_users` is the latest 20 signups with plan name and last active date. |
| `/api/admin/feedback` | GET | 200 `{ ok: true, available, new_count, feedback: [{ id, email, category, message, status, created_at }] }` | The feedback queue, newest first (latest 200). Same `ADMIN_EMAILS` gating as stats. Before the feedback migration is applied, `available: false` with an empty list. |
| `/api/admin/feedback/:id/status` | POST | 200 `{ ok: true, id, status }` | Body `{ "status": "new" \| "done" \| "dismissed" }` — triage a queue item (reopen = back to `new`). Bad status → 400 `invalid_status`; unknown id → 404 `not_found`; pre-migration → 503 `feedback_unavailable`. |

## Errors

| Status | `error` code | Meaning |
| --- | --- | --- |
| 400 | `bad_request` | Malformed JSON or missing required fields. |
| 400 | `bad_token` | Magic link token missing, used, or expired. |
| 400 | `plan_invalid` | Plan failed schema validation (`errors` lists per-field paths). |
| 401 | `unauthorized` | No valid session cookie. |
| 404 | `not_found` | Unknown `/api/*` path. |
| 405 | `method_not_allowed` | Wrong HTTP method for the endpoint. |
| 429 | `rate_limited` | Too many magic-link requests for one email. |
| 500 | `email_not_configured` | No email provider configured (production). |
| 500 | `server_error` | Unexpected failure (details in the Worker log). |
