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

async function verifyCheckoutWithRazorpay(subscriptionId, paymentId) {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    const error = new Error("Razorpay keys are not configured.");
    error.statusCode = 503;
    error.code = "RAZORPAY_NOT_CONFIGURED";
    throw error;
  }
  const auth = Buffer.from(keyId + ":" + keySecret).toString("base64");
  const [subscriptionResponse, paymentResponse] = await Promise.all([
    fetch("https://api.razorpay.com/v1/subscriptions/" + encodeURIComponent(subscriptionId), { headers: { Authorization: "Basic " + auth } }),
    fetch("https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId), { headers: { Authorization: "Basic " + auth } })
  ]);
  const subscription = await subscriptionResponse.json().catch(() => ({}));
  const payment = await paymentResponse.json().catch(() => ({}));
  if (!subscriptionResponse.ok || !paymentResponse.ok) {
    const error = new Error("Razorpay could not verify the subscription payment.");
    error.statusCode = 502;
    throw error;
  }
  if (subscription.id !== subscriptionId || payment.subscription_id !== subscriptionId || !["captured", "authorized"].includes(payment.status)) {
    const error = new Error("Razorpay payment is not a verified capture for this subscription.");
    error.statusCode = 402;
    throw error;
  }
  return { subscription, payment };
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

function getWebhookEventId(payload, rawBody, providerEventId) {
  const providerId = String(providerEventId || payload.id || "").trim();
  if (/^[A-Za-z0-9._:-]{1,160}$/.test(providerId)) return "PROVIDER:" + providerId;

  const event = String(payload.event || "unknown").replace(/[^A-Za-z0-9._+-]/g, "_").slice(0, 80);
  const paymentId = String(payload.payload?.payment?.entity?.id || "");
  if (/^[A-Za-z0-9_-]{1,100}$/.test(paymentId)) return event + ":" + paymentId;

  const subscriptionId = String(payload.payload?.subscription?.entity?.id || "");
  const digest = crypto.createHash("sha256").update(rawBody).digest("hex");
  return event + ":" + (subscriptionId || "unmapped") + ":" + digest;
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
  await saveNamedRecord("RAZORPAY", "RAZORPAY_SUB", payload.id, {
    subscriptionId: payload.id,
    tenantId,
    planId: plan.id,
    status: "pending",
    createdAt: new Date().toISOString()
  });
  return { keyId, subscriptionId: payload.id };
}

async function cancelSubscription(tenantId, cancelAtCycleEnd = true) {
  const subscription = await getNamedRecord(tenantId, "SUBSCRIPTION", "current");
  const subscriptionId = String(subscription?.razorpaySubscriptionId || "");
  if (!subscriptionId) {
    const error = new Error("No Razorpay subscription is connected to this workspace.");
    error.statusCode = 404;
    throw error;
  }
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    const error = new Error("Razorpay keys are not configured.");
    error.statusCode = 503;
    throw error;
  }
  const auth = Buffer.from(keyId + ":" + keySecret).toString("base64");
  const response = await fetch(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
    method: "POST",
    headers: { Authorization: "Basic " + auth, "Content-Type": "application/json" },
    body: JSON.stringify({ cancel_at_cycle_end: cancelAtCycleEnd ? 1 : 0 })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error?.description || "Razorpay subscription could not be cancelled."), { statusCode: 502 });
  await saveNamedRecord(tenantId, "SUBSCRIPTION", "current", {
    ...subscription,
    cancellationRequested: true,
    cancelAtCycleEnd: cancelAtCycleEnd,
    status: cancelAtCycleEnd ? subscription.status : "cancelled",
    cancellationRequestedAt: new Date().toISOString()
  });
  return payload;
}

async function processVerifiedWebhook(rawBody, signature, providerEventId) {
  if (!verifyWebhookBody(rawBody, signature)) {
    const error = new Error("Invalid Razorpay webhook signature.");
    error.statusCode = 401;
    throw error;
  }
  const payload = JSON.parse(rawBody.toString("utf8"));
  const subscriptionEntity = payload.payload?.subscription?.entity || null;
  const paymentEntity = payload.payload?.payment?.entity || null;
  const subscriptionId = String(subscriptionEntity?.id || paymentEntity?.subscription_id || "");
  const eventId = getWebhookEventId(payload, rawBody, providerEventId);
  const existing = await getNamedRecord("RAZORPAY", "RAZORPAY_EVENT", eventId);
  if (existing) return { duplicate: true };

  const mapping = subscriptionId ? await getNamedRecord("RAZORPAY", "RAZORPAY_SUB", subscriptionId) : null;
  const tenantId = String(subscriptionEntity?.notes?.tenantId || paymentEntity?.notes?.tenantId || mapping?.tenantId || "");
  if (tenantId && /^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) {
    const current = await getNamedRecord(tenantId, "SUBSCRIPTION", "current");
    const planId = String(subscriptionEntity?.notes?.planId || paymentEntity?.notes?.planId || current?.planId || "");
    const plan = planId ? getPlan(planId) : null;
    const event = String(payload.event || "");
    const statusMap = {
      "subscription.activated": "active",
      "subscription.charged": "active",
      "subscription.pending": "pending",
      "subscription.halted": "halted",
      "subscription.cancelled": "cancelled",
      "subscription.completed": "cancelled",
      "subscription.paused": "paused",
      "subscription.resumed": "active"
      ,"payment.failed": "past_due"
    };
    const status = statusMap[event];
    if (status || paymentEntity) {
      await saveNamedRecord(tenantId, "SUBSCRIPTION", "current", {
        ...(current || {}),
        ...(plan ? { planId: plan.id, planName: plan.name, messageQuota: plan.monthlyMessageQuota, trialMessageQuota: plan.trialMessageQuota, agentLimit: plan.agentLimit, storageBytes: plan.storageBytes, retentionDays: plan.retentionDays } : {}),
        status: status || current?.status || "pending",
        billingInterval: "monthly",
        razorpaySubscriptionId: subscriptionId,
        currentPeriodEnd: subscriptionEntity?.current_end ? new Date(subscriptionEntity.current_end * 1000).toISOString() : current?.currentPeriodEnd || null,
        lastRazorpayEvent: event,
        updatedAt: new Date().toISOString()
      });
    }
    if (paymentEntity?.id) {
      await saveNamedRecord(tenantId, "PAYMENT", String(paymentEntity.id), {
        paymentId: paymentEntity.id,
        subscriptionId,
        status: String(paymentEntity.status || ""),
        amount: Number(paymentEntity.amount || 0),
        currency: String(paymentEntity.currency || "INR"),
        method: String(paymentEntity.method || ""),
        event,
        createdAt: paymentEntity.created_at ? new Date(paymentEntity.created_at * 1000).toISOString() : new Date().toISOString()
      });
    }
  }
  await saveNamedRecord("RAZORPAY", "RAZORPAY_EVENT", eventId, {
    eventId,
    event: String(payload.event || ""),
    subscriptionId,
    receivedAt: new Date().toISOString()
  });
  return { duplicate: false, event: payload.event, payload };
}

module.exports = { verifySubscriptionCheckout, verifyCheckoutWithRazorpay, verifyWebhookBody, getWebhookEventId, createSubscription, cancelSubscription, processVerifiedWebhook };
