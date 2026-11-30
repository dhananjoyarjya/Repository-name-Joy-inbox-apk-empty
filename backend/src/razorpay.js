"use strict";

const crypto = require("crypto");
const repository = require("./awsRepository");
const { getNamedRecord, saveNamedRecord, createNamedRecordIfAbsent } = repository;
const { getPlan } = require("./subscriptionPolicy");

function isHexSignature(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
}

function isRazorpayId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function verifySubscriptionCheckout({ subscriptionId, paymentId, signature }) {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret || !isRazorpayId(subscriptionId) || !isRazorpayId(paymentId) || !isHexSignature(signature)) return false;
  const expected = crypto.createHmac("sha256", secret).update(paymentId + "|" + subscriptionId).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signature, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function verifyCheckoutWithRazorpay(subscriptionId, paymentId, planId, fetcher = fetch) {
  if (!isRazorpayId(subscriptionId) || !isRazorpayId(paymentId)) {
    throw Object.assign(new Error("Valid Razorpay subscription and payment IDs are required."), { statusCode: 400 });
  }
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    const error = new Error("Razorpay keys are not configured.");
    error.statusCode = 503;
    error.code = "RAZORPAY_NOT_CONFIGURED";
    throw error;
  }
  const expectedPlanId = planId ? monthlyPlanId(planId) : undefined;
  if (planId && !expectedPlanId) {
    const error = new Error("The Razorpay plan for this subscription is not configured.");
    error.statusCode = 503;
    error.code = "RAZORPAY_NOT_CONFIGURED";
    throw error;
  }
  const auth = Buffer.from(keyId + ":" + keySecret).toString("base64");
  const [subscriptionResponse, paymentResponse] = await Promise.all([
    fetcher("https://api.razorpay.com/v1/subscriptions/" + encodeURIComponent(subscriptionId), { headers: { Authorization: "Basic " + auth } }),
    fetcher("https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId), { headers: { Authorization: "Basic " + auth } })
  ]);
  const subscription = await subscriptionResponse.json().catch(() => ({}));
  const payment = await paymentResponse.json().catch(() => ({}));
  if (!subscriptionResponse.ok || !paymentResponse.ok) {
    const error = new Error("Razorpay could not verify the subscription payment.");
    error.statusCode = 502;
    throw error;
  }
  if (subscription.id !== subscriptionId ||
      (expectedPlanId && subscription.plan_id !== expectedPlanId) ||
      payment.subscription_id !== subscriptionId ||
      payment.status !== "captured") {
    const error = new Error("Razorpay payment is not a verified capture for this subscription.");
    error.statusCode = 402;
    throw error;
  }
  return { subscription, payment };
}

function verifyWebhookBody(rawBody, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !Buffer.isBuffer(rawBody) || !isHexSignature(signature)) return false;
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
  const current = await getNamedRecord(tenantId, "SUBSCRIPTION", "current");
  if (current?.razorpaySubscriptionId) {
    if (current.status === "pending") {
      return { keyId, subscriptionId: current.razorpaySubscriptionId };
    }
    if (!["cancelled", "completed"].includes(current.status)) {
      throw Object.assign(new Error("A Razorpay subscription already exists for this workspace."), { statusCode: 409 });
    }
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
  if (typeof cancelAtCycleEnd !== "boolean") {
    throw Object.assign(new Error("cancelAtCycleEnd must be a boolean."), { statusCode: 400 });
  }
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

function webhookEventKey(rawBody) {
  if (!Buffer.isBuffer(rawBody)) throw new TypeError("A raw Razorpay webhook body is required.");
  return "body:" + crypto.createHash("sha256").update(rawBody).digest("hex");
}

async function processVerifiedWebhook(rawBody, signature, providerEventId, persistence = repository) {
  if (!verifyWebhookBody(rawBody, signature)) {
    const error = new Error("Invalid Razorpay webhook signature.");
    error.statusCode = 401;
    throw error;
  }
  let payload;
  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw Object.assign(new Error("Razorpay webhook body is not valid JSON."), { statusCode: 400 });
  }
  if (!payload || typeof payload !== "object" || typeof payload.event !== "string") {
    throw Object.assign(new Error("Razorpay webhook event is missing."), { statusCode: 400 });
  }
  const subscriptionEntity = payload.payload?.subscription?.entity || null;
  const paymentEntity = payload.payload?.payment?.entity || null;
  const subscriptionId = String(subscriptionEntity?.id || paymentEntity?.subscription_id || "");
  const eventId = webhookEventKey(rawBody);
  const receivedAt = new Date().toISOString();
  const safeProviderEventId = typeof providerEventId === "string" && /^[A-Za-z0-9._:-]{1,180}$/.test(providerEventId)
    ? providerEventId
    : undefined;
  const created = await persistence.createNamedRecordIfAbsent("RAZORPAY", "RAZORPAY_EVENT", eventId, {
    eventId,
    providerEventId: safeProviderEventId,
    event: payload.event,
    subscriptionId,
    status: "processing",
    receivedAt
  });
  if (!created) {
    const existing = await persistence.getNamedRecord("RAZORPAY", "RAZORPAY_EVENT", eventId);
    if (existing?.status === "processed") return { duplicate: true };
  }

  const mapping = subscriptionId ? await persistence.getNamedRecord("RAZORPAY", "RAZORPAY_SUB", subscriptionId) : null;
  const notesTenantId = String(subscriptionEntity?.notes?.tenantId || paymentEntity?.notes?.tenantId || "");
  const tenantId = String(mapping?.tenantId || notesTenantId);
  if (mapping?.tenantId && notesTenantId && mapping.tenantId !== notesTenantId) {
    throw Object.assign(new Error("Razorpay subscription workspace mapping does not match the signed event."), { statusCode: 400 });
  }
  if (subscriptionId && (!tenantId || !/^[A-Za-z0-9_-]{1,128}$/.test(tenantId))) {
    throw Object.assign(new Error("Razorpay subscription is not mapped to a customer workspace."), { statusCode: 503 });
  }
  if (tenantId && /^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) {
    const current = await persistence.getNamedRecord(tenantId, "SUBSCRIPTION", "current");
    const planId = String(mapping?.planId || current?.planId || subscriptionEntity?.notes?.planId || paymentEntity?.notes?.planId || "");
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
      "subscription.resumed": "active",
      "payment.failed": "past_due"
    };
    const status = statusMap[event];
    const subscriptionMatches = !subscriptionId || current?.razorpaySubscriptionId === subscriptionId;
    if (subscriptionMatches && (status || paymentEntity)) {
      await persistence.saveNamedRecord(tenantId, "SUBSCRIPTION", "current", {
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
      await persistence.saveNamedRecord(tenantId, "PAYMENT", String(paymentEntity.id), {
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
  await persistence.saveNamedRecord("RAZORPAY", "RAZORPAY_EVENT", eventId, {
    eventId,
    providerEventId: safeProviderEventId,
    event: payload.event,
    subscriptionId,
    status: "processed",
    receivedAt,
    processedAt: new Date().toISOString()
  });
  return { duplicate: false, event: payload.event, payload };
}

module.exports = { verifySubscriptionCheckout, verifyCheckoutWithRazorpay, verifyWebhookBody, webhookEventKey, createSubscription, cancelSubscription, processVerifiedWebhook };
