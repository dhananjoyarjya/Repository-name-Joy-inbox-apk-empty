"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  PLAN_CATALOG,
  TRIAL_DURATION_MS,
  createTrialSubscription,
  resolveSubscriptionStatus,
  assertOutboundAllowed,
  getMonthlyUsagePeriod
} = require("../src/subscriptionPolicy");

test("catalog preserves the five previously discussed plans and trial quotas", () => {
  assert.deepEqual(Object.keys(PLAN_CATALOG), ["lite", "starter", "growth", "business", "pro"]);
  assert.deepEqual(Object.values(PLAN_CATALOG).map((plan) => plan.trialMessageQuota), [2500, 10000, 25000, 37500, 75000]);
  assert.deepEqual(Object.values(PLAN_CATALOG).map((plan) => plan.monthlyPriceInr), [299, 599, 999, 1499, 1999]);
});

test("trial lasts exactly seven days and stores the selected plan limits", () => {
  const start = new Date("2026-11-30T12:00:00.000Z");
  const trial = createTrialSubscription("growth", start);
  assert.equal(new Date(trial.trialEndsAt).getTime() - start.getTime(), TRIAL_DURATION_MS);
  assert.equal(trial.planId, "growth");
  assert.equal(trial.trialMessageQuota, 25000);
  assert.equal(trial.agentLimit, 5);
  assert.equal(trial.storageBytes, 6 * 1024 ** 3);
});

test("unknown plans are rejected", () => {
  assert.throws(() => createTrialSubscription("unlimited"), { statusCode: 400, code: "INVALID_PLAN" });
});

test("trial expiry blocks outbound messaging but active trial permits it within quota", () => {
  const trial = createTrialSubscription("lite", new Date("2026-11-30T00:00:00.000Z"));
  assert.equal(resolveSubscriptionStatus(trial, new Date("2026-12-06T23:59:59.999Z")), "trialing");
  assert.equal(resolveSubscriptionStatus(trial, new Date("2026-12-07T00:00:00.000Z")), "expired");
  assert.deepEqual(assertOutboundAllowed(trial, 2499, new Date("2026-12-01T00:00:00.000Z")), {
    status: "trialing", limit: 2500, remaining: 1
  });
  assert.throws(() => assertOutboundAllowed(trial, 2500, new Date("2026-12-01T00:00:00.000Z")), {
    statusCode: 402, code: "MESSAGE_QUOTA_EXCEEDED"
  });
  assert.throws(() => assertOutboundAllowed(trial, 0, new Date("2026-12-07T00:00:00.000Z")), {
    statusCode: 402, code: "SUBSCRIPTION_REQUIRED"
  });
});

test("paid subscription uses monthly quota and expires at its period end", () => {
  const paid = { status: "active", messageQuota: 40000, currentPeriodEnd: "2026-12-31T00:00:00.000Z" };
  assert.equal(assertOutboundAllowed(paid, 39999, new Date("2026-12-01T00:00:00.000Z")).remaining, 1);
  assert.throws(() => assertOutboundAllowed(paid, 40000, new Date("2026-12-01T00:00:00.000Z")), {
    statusCode: 402, code: "MESSAGE_QUOTA_EXCEEDED"
  });
  assert.throws(() => assertOutboundAllowed(paid, 0, new Date("2027-01-01T00:00:00.000Z")), {
    statusCode: 402, code: "SUBSCRIPTION_REQUIRED"
  });
});

test("monthly usage period uses UTC calendar month", () => {
  assert.equal(getMonthlyUsagePeriod(new Date("2026-11-30T23:59:59.000Z")), "2026-11");
  assert.equal(getMonthlyUsagePeriod(new Date("2026-12-01T00:00:00.000Z")), "2026-12");
});
