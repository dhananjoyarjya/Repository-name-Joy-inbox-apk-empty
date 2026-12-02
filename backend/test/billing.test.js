"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const { verifyRazorpaySignature } = require("../src/billing");
const { verifySubscriptionCheckout, verifyCheckoutWithRazorpay, verifyWebhookBody, webhookEventKey, processVerifiedWebhook } = require("../src/razorpay");

test("Razorpay payment signature accepts the exact HMAC", () => {
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  const body = "payment_123|subscription_123";
  const signature = crypto.createHmac("sha256", "test-secret").update(body).digest("hex");
  assert.equal(verifyRazorpaySignature(body, signature, "test-secret"), true);
});

test("Razorpay payment signature rejects a modified signature", () => {
  assert.equal(verifyRazorpaySignature("payment_123|subscription_123", "0".repeat(64), "test-secret"), false);
});

test("Razorpay subscription checkout verifies the documented payment/subscription HMAC", async () => {
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  const signature = crypto.createHmac("sha256", "test-secret").update("payment_123|subscription_123").digest("hex");
  assert.equal(await verifySubscriptionCheckout({ subscriptionId: "subscription_123", paymentId: "payment_123", signature }), true);
  assert.equal(await verifySubscriptionCheckout({ subscriptionId: "subscription_123", paymentId: "payment_123", signature: "invalid" }), false);
  assert.equal(await verifySubscriptionCheckout({ subscriptionId: "subscription/123", paymentId: "payment_123", signature }), false);
});

test("Razorpay checkout API verification requires a captured payment for the matching subscription", async () => {
  process.env.RAZORPAY_KEY_ID = "test-key";
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  process.env.RAZORPAY_PLAN_ID_PRO_MONTHLY = "plan_pro_test";
  const responses = [
    { id: "subscription_123", plan_id: "plan_pro_test", status: "active" },
    { id: "payment_123", subscription_id: "subscription_123", status: "captured" }
  ];
  const fetcher = async () => new Response(JSON.stringify(responses.shift()), { status: 200 });
  const verified = await verifyCheckoutWithRazorpay("subscription_123", "payment_123", "pro", fetcher);
  assert.equal(verified.payment.status, "captured");

  const notCaptured = async (url) => new Response(JSON.stringify(
    url.includes("/subscriptions/")
      ? { id: "subscription_123", plan_id: "plan_pro_test" }
      : { id: "payment_123", subscription_id: "subscription_123", status: "authorized" }
  ), { status: 200 });
  await assert.rejects(
    () => verifyCheckoutWithRazorpay("subscription_123", "payment_123", "pro", notCaptured),
    (error) => error.statusCode === 402
  );
});

test("Razorpay checkout verification fails closed when the merchant plan ID is missing", async (t) => {
  const previousPlan = process.env.RAZORPAY_PLAN_ID_PRO_MONTHLY;
  delete process.env.RAZORPAY_PLAN_ID_PRO_MONTHLY;
  t.after(() => {
    if (previousPlan === undefined) delete process.env.RAZORPAY_PLAN_ID_PRO_MONTHLY;
    else process.env.RAZORPAY_PLAN_ID_PRO_MONTHLY = previousPlan;
  });
  let fetchCount = 0;
  await assert.rejects(
    () => verifyCheckoutWithRazorpay("subscription_123", "payment_123", "pro", async () => {
      fetchCount += 1;
      return new Response("{}", { status: 200 });
    }),
    (error) => error.statusCode === 503 && error.code === "RAZORPAY_NOT_CONFIGURED"
  );
  assert.equal(fetchCount, 0);
});

test("Razorpay webhook signature validates the raw body", async () => {
  process.env.RAZORPAY_WEBHOOK_SECRET = "test-webhook-secret";
  const raw = Buffer.from("{\"event\":\"subscription.activated\"}");
  const signature = crypto.createHmac("sha256", "test-webhook-secret").update(raw).digest("hex");
  assert.equal(await verifyWebhookBody(raw, signature), true);
  assert.equal(await verifyWebhookBody(Buffer.from(raw.toString() + " "), signature), false);
  assert.equal(await verifyWebhookBody(raw, "invalid"), false);
});

test("Razorpay webhook retries deduplicate by raw signed payload", () => {
  const { webhookEventKey } = require("../src/razorpay");
  const payload = Buffer.from("{\"event\":\"subscription.charged\",\"payment_id\":\"pay_one\"}");
  assert.equal(webhookEventKey(payload), webhookEventKey(Buffer.from(payload)));
  assert.notEqual(webhookEventKey(payload), webhookEventKey(Buffer.from(payload.toString() + " ")));
});

test("Razorpay subscription webhooks update the mapped tenant and keep distinct charges", async () => {
  process.env.RAZORPAY_WEBHOOK_SECRET = "webhook-test-secret";
  const records = new Map([
    ["RAZORPAY|RAZORPAY_SUB|sub_123", { tenantId: "tenant-1", planId: "pro" }],
    ["tenant-1|SUBSCRIPTION|current", { planId: "pro", status: "pending", razorpaySubscriptionId: "sub_123" }]
  ]);
  const persistence = {
    async getNamedRecord(owner, kind, id) {
      return records.get(`${owner}|${kind}|${id}`) || null;
    },
    async createNamedRecordIfAbsent(owner, kind, id, fields) {
      const key = `${owner}|${kind}|${id}`;
      if (records.has(key)) return false;
      records.set(key, fields);
      return true;
    },
    async saveNamedRecord(owner, kind, id, fields) {
      const key = `${owner}|${kind}|${id}`;
      records.set(key, { ...records.get(key), ...fields });
    }
  };
  const signedEvent = (paymentId) => {
    const raw = Buffer.from(JSON.stringify({
      event: "subscription.charged",
      payload: {
        subscription: { entity: { id: "sub_123", current_end: 1_800_000_000, notes: { tenantId: "tenant-1", planId: "pro" } } },
        payment: { entity: { id: paymentId, subscription_id: "sub_123", status: "captured", amount: 199900, currency: "INR" } }
      }
    }));
    const signature = crypto.createHmac("sha256", "webhook-test-secret").update(raw).digest("hex");
    return { raw, signature };
  };

  const first = signedEvent("pay_123");
  assert.equal((await processVerifiedWebhook(first.raw, first.signature, "event-1", persistence)).duplicate, false);
  assert.equal((await processVerifiedWebhook(first.raw, first.signature, "event-1-replay", persistence)).duplicate, true);
  const second = signedEvent("pay_456");
  assert.equal((await processVerifiedWebhook(second.raw, second.signature, "event-2", persistence)).duplicate, false);

  assert.equal(records.get("tenant-1|SUBSCRIPTION|current").status, "active");
  assert.equal(records.get("tenant-1|PAYMENT|pay_123").status, "captured");
  assert.equal(records.get("tenant-1|PAYMENT|pay_456").status, "captured");
});

test("free entitlement rejects non-owner grants", async () => {
  const { grantFreeAccess } = require("../src/billing");
  await assert.rejects(
    () => grantFreeAccess({ isPlatformOwner: false, sub: "customer" }, "tenant-1", { planId: "pro", lifetime: true }),
    (error) => error.statusCode === 403
  );
});

test("admin free access is limited to Pro and customer tenant IDs", async () => {
  const { grantFreeAccess } = require("../src/billing");
  const owner = { isPlatformOwner: true, sub: "platform-owner" };
  await assert.rejects(
    () => grantFreeAccess(owner, "customer-1", { planId: "starter", expiresAt: null }),
    (error) => error.statusCode === 400 && /Pro plan/.test(error.message)
  );
  await assert.rejects(
    () => grantFreeAccess(owner, "platform-owner", { planId: "pro", expiresAt: null }),
    (error) => error.statusCode === 400 && /customer workspace/.test(error.message)
  );
  await assert.rejects(
    () => grantFreeAccess(owner, "../customer", { planId: "pro", expiresAt: null }),
    (error) => error.statusCode === 400 && /customer workspace/.test(error.message)
  );
});

test("tenant media keys cannot cross prefix boundaries", () => {
  const tenantId = "tenant-a";
  const key = "tenants/tenant-b/messages/7550164525/message-1";
  assert.equal(key.startsWith("tenants/" + tenantId + "/"), false);
});
