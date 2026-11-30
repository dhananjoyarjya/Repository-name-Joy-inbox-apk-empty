"use strict";

const { ownerPartition, getNamedRecord, saveNamedRecord } = require("./awsRepository");
const { incrementCounterIfBelow, decrementCounter } = require("./awsStorage");
const {
  PLAN_CATALOG,
  getPlan,
  createTrialSubscription,
  resolveSubscriptionStatus,
  assertOutboundAllowed,
  getMonthlyUsagePeriod
} = require("./subscriptionPolicy");

function tenantRecordId(tenantId) {
  if (typeof tenantId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) {
    throw new TypeError("A valid authenticated tenant ID is required.");
  }
  return tenantId;
}

async function getSubscriptionOverview(tenantId, now = new Date()) {
  const id = tenantRecordId(tenantId);
  const [subscription, eligibility, entitlement] = await Promise.all([
    getNamedRecord(id, "SUBSCRIPTION", "current"),
    getNamedRecord(id, "TRIAL", "eligibility"),
    getNamedRecord(id, "ENTITLEMENT", "current")
  ]);
  const entitlementActive = entitlement?.status === "active" && (!entitlement.expiresAt || new Date(entitlement.expiresAt).getTime() > now.getTime());
  const effectiveSubscription = entitlementActive ? {
    planId: entitlement.planId,
    status: "active",
    billingInterval: "admin_free",
    messageQuota: getPlan(entitlement.planId).monthlyMessageQuota,
    currentPeriodEnd: entitlement.expiresAt || null
  } : subscription;
  const status = resolveSubscriptionStatus(effectiveSubscription, now);
  let usage = 0;
  let quota = 0;
  if (effectiveSubscription && (status === "trialing" || status === "active")) {
    const period = status === "trialing" ? "TRIAL" : getMonthlyUsagePeriod(now);
    const counter = await getNamedRecord(id, "USAGE", period);
    usage = Number(counter?.count || 0);
    quota = status === "trialing" ? Number(subscription.trialMessageQuota || 0) : Number(effectiveSubscription.messageQuota || 0);
  }
  const plan = effectiveSubscription ? getPlan(effectiveSubscription.planId) : null;
  return {
    plans: Object.values(PLAN_CATALOG),
    eligibility: { trialAvailable: !eligibility || eligibility.used !== true, trialUsed: Boolean(eligibility?.used) },
    subscription: effectiveSubscription ? {
      ...effectiveSubscription,
      status,
      usage,
      remainingMessages: Math.max(0, quota - usage),
      messageQuota: quota,
      plan: plan?.id || subscription.planId
    } : null
  };
}

async function startTrial(tenantId, planId, profile = {}, now = new Date()) {
  const id = tenantRecordId(tenantId);
  const plan = getPlan(planId);
  const existing = await getNamedRecord(id, "SUBSCRIPTION", "current");
  if (existing) {
    const status = resolveSubscriptionStatus(existing, now);
    if (status === "trialing" && existing.planId === plan.id) return existing;
    const error = new Error("A trial or subscription has already been used for this workspace.");
    error.statusCode = 409;
    error.code = "TRIAL_ALREADY_USED";
    throw error;
  }

  const trial = createTrialSubscription(plan.id, now);
  const marker = {
    used: true,
    status: "used",
    planId: plan.id,
    trialStartedAt: trial.trialStartedAt,
    trialEndsAt: trial.trialEndsAt,
    customerEmail: String(profile.email || "").trim().toLowerCase().slice(0, 254),
    createdAt: trial.trialStartedAt
  };

  try {
    await saveNamedRecord(id, "TRIAL", "eligibility", marker, { createOnly: true });
  } catch (error) {
    if (error.statusCode !== 409) throw error;
    const previous = await getNamedRecord(id, "TRIAL", "eligibility");
    if (!previous || previous.planId !== plan.id || !previous.trialStartedAt) {
      const conflict = new Error("This customer has already used the one-time free trial.");
      conflict.statusCode = 409;
      conflict.code = "TRIAL_ALREADY_USED";
      throw conflict;
    }
    const recovered = createTrialSubscription(previous.planId, new Date(previous.trialStartedAt));
    return saveNamedRecord(id, "SUBSCRIPTION", "current", recovered);
  }

  await saveNamedRecord(id, "SUBSCRIPTION", "current", trial);
  return trial;
}

async function reserveOutboundMessage(tenantId, now = new Date()) {
  const id = tenantRecordId(tenantId);
  const [subscription, entitlement] = await Promise.all([
    getNamedRecord(id, "SUBSCRIPTION", "current"),
    getNamedRecord(id, "ENTITLEMENT", "current")
  ]);
  const entitlementActive = entitlement?.status === "active" && (!entitlement.expiresAt || new Date(entitlement.expiresAt).getTime() > now.getTime());
  const effectiveSubscription = entitlementActive ? {
    planId: entitlement.planId,
    status: "active",
    messageQuota: getPlan(entitlement.planId).monthlyMessageQuota,
    currentPeriodEnd: entitlement.expiresAt || null
  } : subscription;
  const status = resolveSubscriptionStatus(effectiveSubscription, now);
  if (!effectiveSubscription || (status !== "trialing" && status !== "active")) {
    assertOutboundAllowed(effectiveSubscription, 0, now);
  }
  const period = status === "trialing" ? "TRIAL" : getMonthlyUsagePeriod(now);
  const counter = await getNamedRecord(id, "USAGE", period);
  const used = Number(counter?.count || 0);
  const allowance = assertOutboundAllowed(effectiveSubscription, used, now);
  const key = { PK: ownerPartition(id), SK: "USAGE#" + period };
  const count = await incrementCounterIfBelow(key.PK, key.SK, allowance.limit);
  return {
    tenantId: id,
    period,
    count,
    remaining: Math.max(0, allowance.limit - count),
    release: () => decrementCounter(key.PK, key.SK)
  };
}

module.exports = {
  getSubscriptionOverview,
  startTrial,
  reserveOutboundMessage
};
