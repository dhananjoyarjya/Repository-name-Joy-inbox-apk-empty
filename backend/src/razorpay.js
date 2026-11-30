"use strict";

const crypto = require("crypto");
const { getNamedRecord, saveNamedRecord } = require("./awsRepository");
const { getPlan } = require("./subscriptionPolicy");

function verifySubscriptionCheckout({ subscriptionId, paymentId, signature }) {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret || typeof subscriptionId !== "string" || typeof paymentId !== "string" || typeof signature !== "string") return false;
  const expected = crypto.createHmac("sha256", secret).update(paymentId + "|" + subscriptionId).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signature, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyWebhookBody(rawBody, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || typeof signature !== "string") return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signature, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function monthlyPlanId(planId) {
  const plan = getPlan(planId);
  const map = {
    lite: "RAZORPAY_PLAN_ID_LITE_MONTHLY",
    starter: "RAZORPAY_PLAN_ID_STARTER_MONTHLY",
    growth: "RAZORPAY_PLAN_ID_GROWTH_MONTHLY",
    business: "RAZORPAY_PLAN_ID_BUSINESS_MONTHLY",
    pro: "RAZORPAY_PLAN_ID_PRO_MONTHLY"
  };
  return process.env[map[plan.id]];
}

async function createSubscription(tenantId, planId, interval = "monthly") {
  if (interval !== "monthly") {
    const error = new Error("Only owner-configured monthly billing is currently available.");
    error.statusCode = 400;
    throw error;
  }
  const plan = getPlan(planId);
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const razorpayPlanId = monthlyPlanId(plan.id);
  if (!keyId || !keySecret || !razorpayPlanId) {
    const error = new Error("Razorpay monthly subscription plans are not configured.");
    error.statusCode = 503;
    error.code = "RAZORPAY_NOT_CONFIGURED";
    throw error;
  }
  const auth = Buffer.from(keyId + ":" + keySecret).toString("base64");
  const response = await fetch("https://api.razorpay.com/v1/subscriptions", {
    method: "POST",
    headers: { Authorization: "Basic " + auth, "Content-Type": "application/json" },
    body: JSON.stringify({ plan_id: razorpayPlanId, total_count: 120, quantity: 1, customer_notify: 1, notes: { tenantId, planId: plan.id } })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.id) throw Object.assign(new Error(payload.error?.description || "Razorpay subscription could not be created."), { statusCode: 502 });
  await saveNamedRecord(tenantId, "SUBSCRIPTION", "current", {
    planId: plan.id,
    planName: plan.name,
    status: "pending",
    billingInterval: "monthly",
    razorpaySubscriptionId: payload.id,
    messageQuota: plan.monthlyMessageQuota,
    trialMessageQuota: plan.trialMessageQuota,
    agentLimit: plan.agentLimit,
    storageBytes: plan.storageBytes,
    retentionDays: plan.retentionDays,
    createdAt: new Date().toISOString()
  });
  return { keyId, subscriptionId: payload.id };
}

async function processVerifiedWebhook(rawBody, signature) {
  if (!verifyWebhookBody(rawBody, signature)) {
    const error = new Error("Invalid Razorpay webhook signature.");
    error.statusCode = 401;
    throw error;
  }
  const payload = JSON.parse(rawBody.toString("utf8"));
  const eventId = String(payload.event || "") + ":" + String(payload.payload?.subscription?.entity?.id || payload.payload?.payment?.entity?.id || crypto.randomUUID());
  const existing = await getNamedRecord("RAZORPAY", "RAZORPAY_EVENT", eventId);
  if (existing) return { duplicate: true };
  await saveNamedRecord("RAZORPAY", "RAZORPAY_EVENT", eventId, { eventId, event: payload.event, receivedAt: new Date().toISOString() });
  return { duplicate: false, event: payload.event, payload };
}

module.exports = { verifySubscriptionCheckout, verifyWebhookBody, createSubscription, processVerifiedWebhook };
