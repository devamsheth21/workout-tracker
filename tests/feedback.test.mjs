// feedback.test.mjs — feedback queue: pure validation, endpoint gating,
// submit -> admin list -> status flow, rate limit, pre-migration degrade.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/worker.js";
import { createFakeD1 } from "./fakeD1.mjs";
import {
  validateFeedback,
  feedbackRateLimited,
  isValidFeedbackStatus,
  FEEDBACK_DAILY_LIMIT,
} from "../worker/feedback.js";

const BASE = "https://tracker.test";
const ADMIN = "owner@example.com";

function env(extra = {}) {
  return { DB: createFakeD1(), ENVIRONMENT: "dev", ADMIN_EMAILS: ADMIN, ...extra };
}

async function call(env, path, { method = "GET", body = null, cookie = null } = {}) {
  const headers = {};
  if (body !== null) headers["Content-Type"] = "application/json";
  if (cookie) headers["Cookie"] = cookie;
  const res = await worker.fetch(
    new Request(BASE + path, { method, headers, body: body === null ? null : JSON.stringify(body) }),
    env,
    {},
  );
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function signIn(env, email) {
  const req = await call(env, "/api/auth/request-link", { method: "POST", body: { email } });
  const token = new URL(req.data.devLink).searchParams.get("token");
  const verify = await worker.fetch(new Request(`${BASE}/api/auth/verify?token=${token}`), env, {});
  assert.equal(verify.status, 302);
  return verify.headers.get("set-cookie").split(";")[0];
}

test("validateFeedback: category + length rules, trims message", () => {
  assert.deepEqual(
    validateFeedback({ category: "feature", message: "  Please add dark mode toggle  " }),
    { ok: true, category: "feature", message: "Please add dark mode toggle" },
  );
  assert.equal(validateFeedback({ category: "FEATURE", message: "0123456789" }).ok, true);
  assert.equal(validateFeedback({ category: "bug", message: "x".repeat(1000) }).ok, true);
  assert.equal(validateFeedback({ category: "idea", message: "0123456789" }).error, "invalid_category");
  assert.equal(validateFeedback({ message: "0123456789" }).error, "invalid_category");
  assert.equal(validateFeedback({ category: "other", message: "short" }).error, "message_too_short");
  assert.equal(validateFeedback({ category: "other", message: "   padded   " }).error, "message_too_short");
  assert.equal(validateFeedback({ category: "other", message: "x".repeat(1001) }).error, "message_too_long");
  assert.equal(validateFeedback(null).error, "invalid_category");
  assert.equal(validateFeedback({ category: "bug", message: 42 }).error, "message_too_short");
});

test("rate limit + status helpers", () => {
  assert.equal(feedbackRateLimited(0), false);
  assert.equal(feedbackRateLimited(FEEDBACK_DAILY_LIMIT - 1), false);
  assert.equal(feedbackRateLimited(FEEDBACK_DAILY_LIMIT), true);
  assert.equal(feedbackRateLimited(undefined), false);
  for (const s of ["new", "done", "dismissed"]) assert.equal(isValidFeedbackStatus(s), true);
  for (const s of ["open", "", null, "DONE"]) assert.equal(isValidFeedbackStatus(s), false);
});

test("submit -> admin list -> status transitions", async () => {
  const e = env();
  const user = await signIn(e, "friend@example.com");
  const admin = await signIn(e, ADMIN);

  const sub = await call(e, "/api/me/feedback", {
    method: "POST", cookie: user,
    body: { category: "feature", message: "Please add a weekly summary email" },
  });
  assert.equal(sub.status, 200);
  assert.equal(sub.data.ok, true);
  assert.ok(sub.data.id);

  const list = await call(e, "/api/admin/feedback", { cookie: admin });
  assert.equal(list.status, 200);
  assert.equal(list.data.available, true);
  assert.equal(list.data.new_count, 1);
  assert.equal(list.data.feedback.length, 1);
  const item = list.data.feedback[0];
  assert.equal(item.id, sub.data.id);
  assert.equal(item.email, "friend@example.com", "email snapshot from session");
  assert.equal(item.category, "feature");
  assert.equal(item.status, "new");

  const done = await call(e, `/api/admin/feedback/${item.id}/status`, {
    method: "POST", cookie: admin, body: { status: "done" },
  });
  assert.equal(done.status, 200);
  assert.equal(done.data.status, "done");

  const after = await call(e, "/api/admin/feedback", { cookie: admin });
  assert.equal(after.data.new_count, 0);
  assert.equal(after.data.feedback[0].status, "done");

  const reopen = await call(e, `/api/admin/feedback/${item.id}/status`, {
    method: "POST", cookie: admin, body: { status: "new" },
  });
  assert.equal(reopen.status, 200);
  const dismiss = await call(e, `/api/admin/feedback/${item.id}/status`, {
    method: "POST", cookie: admin, body: { status: "dismissed" },
  });
  assert.equal(dismiss.status, 200);
  const final = await call(e, "/api/admin/feedback", { cookie: admin });
  assert.equal(final.data.feedback[0].status, "dismissed");
});

test("gating: logged out 401, non-admin 403, bad input 400, unknown id 404", async () => {
  const e = env();
  const user = await signIn(e, "friend@example.com");
  const admin = await signIn(e, ADMIN);

  assert.equal((await call(e, "/api/me/feedback", {
    method: "POST", body: { category: "bug", message: "0123456789" },
  })).status, 401);
  assert.equal((await call(e, "/api/admin/feedback")).status, 401);
  assert.equal((await call(e, "/api/admin/feedback", { cookie: user })).status, 403);
  assert.equal((await call(e, "/api/admin/feedback/abc/status", {
    method: "POST", cookie: user, body: { status: "done" },
  })).status, 403);

  const badCat = await call(e, "/api/me/feedback", {
    method: "POST", cookie: user, body: { category: "idea", message: "0123456789" },
  });
  assert.equal(badCat.status, 400);
  assert.equal(badCat.data.error, "invalid_category");

  const badStatus = await call(e, "/api/admin/feedback/abc/status", {
    method: "POST", cookie: admin, body: { status: "open" },
  });
  assert.equal(badStatus.status, 400);
  assert.equal(badStatus.data.error, "invalid_status");

  const missing = await call(e, "/api/admin/feedback/nope/status", {
    method: "POST", cookie: admin, body: { status: "done" },
  });
  assert.equal(missing.status, 404);
});

test("rate limit: 10/day/user then 429", async () => {
  const e = env();
  const user = await signIn(e, "chatty@example.com");
  for (let i = 0; i < FEEDBACK_DAILY_LIMIT; i++) {
    const r = await call(e, "/api/me/feedback", {
      method: "POST", cookie: user,
      body: { category: "other", message: `Feedback number ${i} here` },
    });
    assert.equal(r.status, 200, `submission ${i + 1} accepted`);
  }
  const over = await call(e, "/api/me/feedback", {
    method: "POST", cookie: user,
    body: { category: "other", message: "One feedback too many today" },
  });
  assert.equal(over.status, 429);
  assert.equal(over.data.error, "too_many_requests");
});

test("pre-migration: submit 503s cleanly, admin list empty, status 503s", async () => {
  const e = env({ DB: createFakeD1({ noFeedback: true }) });
  const user = await signIn(e, "friend@example.com");
  const admin = await signIn(e, ADMIN);

  const sub = await call(e, "/api/me/feedback", {
    method: "POST", cookie: user,
    body: { category: "feature", message: "Please add a weekly summary" },
  });
  assert.equal(sub.status, 503);
  assert.equal(sub.data.error, "feedback_unavailable");
  assert.match(sub.data.message, /try again shortly/);

  const list = await call(e, "/api/admin/feedback", { cookie: admin });
  assert.equal(list.status, 200);
  assert.deepEqual(
    { available: list.data.available, new_count: list.data.new_count, feedback: list.data.feedback },
    { available: false, new_count: 0, feedback: [] },
  );

  const st = await call(e, "/api/admin/feedback/abc/status", {
    method: "POST", cookie: admin, body: { status: "done" },
  });
  assert.equal(st.status, 503);
});
