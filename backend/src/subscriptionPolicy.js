"use strict";

const PLAN_CATALOG = Object.freeze({
  lite: Object.freeze({ id: "lite", name: "Lite", monthlyPriceInr: 299, annualPriceInr: 2990, monthlyMessageQuota: 10000, trialMessageQuota: 2500, agentLimit: 1, storageBytes: 1 * 1024 ** 3, retentionDays: 90 }),
  starter: Object.freeze({ id: "starter", name: "Starter", monthlyPriceInr: 599, annualPriceInr: 5990, monthlyMessageQuota: 40000, trialMessageQuota: 10000, agentLimit: 2, storageBytes: 3 * 1024 ** 3, retentionDays: 180 }),
  growth: Object.freeze({ id: "growth", name: "Growth", monthlyPriceInr: 999, annualPriceInr: 9990, monthlyMessageQuota: 100000, trialMessageQuota: 25000, agentLimit: 5, storageBytes: 6 * 1024 ** 3, retentionDays: 365 }),
  business: Object.freeze({ id: "business", name: "Business", monthlyPriceInr: 1499, annualPriceInr: 14990, monthlyMessageQuota: 150000, trialMessageQuota: 37500, agentLimit: 5, storageBytes: 6 * 1024 ** 3, retentionDays: 365 }),
  pro: Object.freeze({ id: "pro", name: "Pro", monthlyPriceInr: 1999, annualPriceInr: 19990, monthlyMessageQuota: 300000, trialMessageQuota: 75000, agentLimit: 10, storageBytes: 15 * 1024 ** 3, retentionDays: 365 })
});

const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

function getPlan(planId) {
  if (typeof planId !== "string" || !Object.hasOwn(PLAN_CATALOG, planId.toLowerCase())) {
    const error = new Error("Choose a valid Joy Inbox subscription plan.");
    error.statusCode = 400;
    error.code = "INVALID_PLAN";
    throw error;
  }
  return PLAN_CATALOG[planId.toLowerCase()];
}

function createTrialSubscription(planId, now = new Date()) {
  const plan = getPlan(planId);
  const start = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(start.getTime())) throw new TypeError("A valid trial start time is required.");
  const end = new Date(start.getTime() + TRIAL_DURATION_MS);
  return {
    planId: plan.id,
    planName: plan.name,
    status: "trialing",
    billingInterval: "trial",
    trialStartedAt: start.toISOString(),
    trialEndsAt: end.toISOString(),
    trialDurationDays: 7,
    messageQuota: plan.monthlyMessageQuota,
    trialMessageQuota: plan.trialMessageQuota,
    agentLimit: plan.agentLimit,
    storageBytes: plan.storageBytes,
    retentionDays: plan.retentionDays,
    currency: "INR",
    metaChargesPaidByCustomer: true
  };
}

function resolveSubscriptionStatus(subscription, now = new Date()) {
  if (!subscription || typeof subscription !== "object") return "not_started";
  const current = now instanceof Date ? now : new Date(now);
  if (subscription.status === "trialing") {
    const end = new Date(subscription.trialEndsAt || 0);
    return !Number.isNaN(end.getTime()) && current.getTime() >= end.getTime() ? "expired" : "trialing";
  }
  if (subscription.status === "active") {
    if (subscription.currentPeriodEnd) {
      const end = new Date(subscription.currentPeriodEnd);
      if (!Number.isNaN(end.getTime()) && current.getTime() >= end.getTime()) return "expired";
    }
    return "active";
  }
  return subscription.status || "not_started";
}

function createHttpError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  error.retryable = false;
  return error;
}

function assertOutboundAllowed(subscription, usedCount, now = new Date()) {
  const status = resolveSubscriptionStatus(subscription, now);
  if (status !== "trialing" && status !== "active") {
    throw createHttpError(402, "SUBSCRIPTION_REQUIRED", "Your trial has ended. Choose a subscription to continue sending messages.");
  }
  const limit = status === "trialing"
    ? Number(subscription.trialMessageQuota || 0)
    : Number(subscription.messageQuota || 0);
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw createHttpError(402, "SUBSCRIPTION_REQUIRED", "Your account does not have an active messaging quota.");
  }
  if (Number(usedCount || 0) >= limit) {
    throw createHttpError(402, "MESSAGE_QUOTA_EXCEEDED", "Your message quota is exhausted. Upgrade your plan to continue sending.");
  }
  return { status, limit, remaining: limit - Number(usedCount || 0) };
}

function getMonthlyUsagePeriod(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) throw new TypeError("A valid usage date is required.");
  return date.toISOString().slice(0, 7);
}

module.exports = {
  PLAN_CATALOG,
  TRIAL_DURATION_MS,
  getPlan,
  createTrialSubscription,
  resolveSubscriptionStatus,
  assertOutboundAllowed,
  getMonthlyUsagePeriod
};
