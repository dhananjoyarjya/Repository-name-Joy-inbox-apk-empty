const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeUserSub,
  workspaceIdForUser,
  createTrialSubscription,
  getSubscriptionStatus,
  isSubscriptionEntitled,
  workspaceKey,
  membershipKey,
  provisionCustomerWorkspace
} = require("../src/workspaces");

test("workspace IDs are deterministic and scoped to one Cognito user", () => {
  const first = workspaceIdForUser("12345678-1234-1234-1234-123456789012");
  assert.equal(first, workspaceIdForUser("12345678-1234-1234-1234-123456789012"));
  assert.notEqual(first, workspaceIdForUser("22345678-1234-1234-1234-123456789012"));
  assert.match(first, /^[a-f0-9]{32}$/);
});

test("new workspaces receive a seven-day trial subscription", () => {
  const start = new Date("2026-11-29T12:00:00.000Z");
  const trial = createTrialSubscription(start);
  assert.equal(trial.status, "trialing");
  assert.equal(trial.planId, "trial");
  assert.equal(trial.trialStartedAt, "2026-11-29T12:00:00.000Z");
  assert.equal(trial.trialEndsAt, "2026-12-06T12:00:00.000Z");
  assert.equal(trial.currentPeriodEndsAt, trial.trialEndsAt);
});

test("trial access ends exactly at the seven-day expiry", () => {
  const start = new Date("2026-11-29T12:00:00.000Z");
  const trial = createTrialSubscription(start);
  assert.equal(getSubscriptionStatus(trial, new Date("2026-12-06T11:59:59.999Z")), "trialing");
  assert.equal(getSubscriptionStatus(trial, new Date("2026-12-06T12:00:00.000Z")), "expired");
  assert.equal(isSubscriptionEntitled(trial, new Date("2026-12-06T11:59:59.999Z")), true);
  assert.equal(isSubscriptionEntitled(trial, new Date("2026-12-06T12:00:00.000Z")), false);
});

test("only trialing and active subscriptions are entitled", () => {
  assert.equal(isSubscriptionEntitled({ status: "active" }), true);
  assert.equal(isSubscriptionEntitled({ status: "past_due" }), false);
  assert.equal(isSubscriptionEntitled({ status: "canceled" }), false);
  assert.equal(isSubscriptionEntitled(null), false);
});

test("workspace and membership keys are namespaced", () => {
  const id = workspaceIdForUser("12345678-1234-1234-1234-123456789012");
  assert.deepEqual(workspaceKey(id), { PK: `WORKSPACE#${id}`, SK: "PROFILE" });
  assert.deepEqual(membershipKey("12345678-1234-1234-1234-123456789012", id), {
    PK: "USER#12345678-1234-1234-1234-123456789012",
    SK: `WORKSPACE#${id}`
  });
});

test("workspace helpers reject invalid identities", () => {
  assert.throws(() => normalizeUserSub("bad"));
  assert.throws(() => workspaceKey("../bad"));
});

test("Cognito events other than confirmed self-signup are ignored", async () => {
  const event = { triggerSource: "PostAuthentication_Authentication", request: { userAttributes: {} } };
  assert.equal(await provisionCustomerWorkspace(event), event);
});
