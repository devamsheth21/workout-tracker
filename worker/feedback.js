// feedback.js — feedback / feature-request queue logic (pure, unit-tested).
// worker.js owns the SQL; validation and limits live here.

export const FEEDBACK_CATEGORIES = ["feature", "bug", "other"];
export const FEEDBACK_STATUSES = ["new", "done", "dismissed"];
export const FEEDBACK_MIN_CHARS = 10;
export const FEEDBACK_MAX_CHARS = 1000;
// Per user, rolling 24h. Generous for real use, stops queue flooding.
export const FEEDBACK_DAILY_LIMIT = 10;

export function isValidFeedbackStatus(status) {
  return FEEDBACK_STATUSES.includes(status);
}

// Validate a POST /api/me/feedback body. Returns
// { ok: true, category, message } with the message trimmed, or
// { ok: false, error } with a stable error code for the client.
export function validateFeedback(body) {
  const category = typeof body?.category === "string" ? body.category.trim().toLowerCase() : "";
  if (!FEEDBACK_CATEGORIES.includes(category)) {
    return { ok: false, error: "invalid_category" };
  }
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (message.length < FEEDBACK_MIN_CHARS) {
    return { ok: false, error: "message_too_short" };
  }
  if (message.length > FEEDBACK_MAX_CHARS) {
    return { ok: false, error: "message_too_long" };
  }
  return { ok: true, category, message };
}

// Rate-limit decision: count is submissions in the last 24h.
export function feedbackRateLimited(countInLastDay) {
  return (countInLastDay ?? 0) >= FEEDBACK_DAILY_LIMIT;
}
