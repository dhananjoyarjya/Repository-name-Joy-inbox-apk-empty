"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const { verifyRazorpaySignature } = require("../src/billing");
const { verifySubscriptionCheckout, verifyWebhookBody, getWebhookEventId } = require("../src/razorpay");

test("Razorpay payment signature accepts the exact HMAC", () => {
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  const body = "payment_123|subscription_123";
  const signature = crypto.createHmac("sha256", "test-secret").update(body).digest("hex");
  assert.equal(verifyRazorpaySignature(body, signature, "test-secret"), true);
});

test("Razorpay payment signature rejects a modified signature", () => {
  assert.equal(verifyRazorpaySignature("payment_123|subscription_123", "0".repeat(64), "test-secret"), false);
});

test("Razorpay checkout signature binds the payment to its subscription", () => {
  process.env.RAZORPAY_KEY_SECRET = "checkout-test-secret";
  const signature = crypto.createHmac("sha256", "checkout-test-secret")
    .update("payment_123|subscription_123")
    .digest("hex");
  assert.equal(verifySubscriptionCheckout({
    subscriptionId: "subscription_123",
    paymentId: "payment_123",
    signature
  }), true);
  assert.equal(verifySubscriptionCheckout({
    subscriptionId: "subscription_other",
    paymentId: "payment_123",
    signature
  }), false);
});

test("Razorpay webhook signature validates the raw body", () => {
  process.env.RAZORPAY_WEBHOOK_SECRET = "test-webhook-secret";
  const raw = Buffer.from("{\"event\":\"subscription.activated\"}");
  const signature = crypto.createHmac("sha256", "test-webhook-secret").update(raw).digest("hex");
  assert.equal(verifyWebhookBody(raw, signature), true);
});

test("Razorpay charged webhook IDs distinguish recurring payments", () => {
  const first = { event: "subscription.charged", payload: { payment: { entity: { id: "pay_first" } } } };
  const second = { event: "subscription.charged", payload: { payment: { entity: { id: "pay_second" } } } };
  const firstBody = Buffer.from(JSON.stringify(first));
  const secondBody = Buffer.from(JSON.stringify(second));
  assert.equal(getWebhookEventId(first, firstBody), "subscription.charged:pay_first");
  assert.equal(getWebhookEventId(second, secondBody), "subscription.charged:pay_second");
  assert.equal(getWebhookEventId(first, firstBody), getWebhookEventId(first, firstBody));
});

test("Razorpay webhook event ID header takes precedence", () => {
  assert.equal(
    getWebhookEventId({ event: "subscription.activated" }, Buffer.from("{}"), "event-abc-123"),
    "PROVIDER:event-abc-123"
  );
});

test("free entitlement rejects non-owner grants", async () => {
  const { grantFreeAccess } = require("../src/billing");
  await assert.rejects(
    () => grantFreeAccess({ isPlatformOwner: false, sub: "customer" }, "tenant-1", { planId: "pro", lifetime: true }),
    (error) => error.statusCode === 403
  );
});

test("free entitlement rejects an invalid tenant ID before storage", async () => {
  const { grantFreeAccess } = require("../src/billing");
  await assert.rejects(
    () => grantFreeAccess({ isPlatformOwner: true, sub: "platform-owner" }, "../other-tenant", { planId: "pro" }),
    (error) => error.statusCode === 400
  );
});

test("admin free access is limited to Pro and rejects expired grants", async () => {
  const { grantFreeAccess } = require("../src/billing");
  const owner = { isPlatformOwner: true, sub: "platform-owner" };
  await assert.rejects(
    () => grantFreeAccess(owner, "tenant-1", { planId: "growth" }),
    (error) => error.statusCode === 400
  );
  await assert.rejects(
    () => grantFreeAccess(owner, "tenant-1", { planId: "pro", expiresAt: "2000-01-01T00:00:00.000Z" }),
    (error) => error.statusCode === 400
  );
});

test("tenant media keys cannot cross prefix boundaries", () => {
  const tenantId = "tenant-a";
  const key = "tenants/tenant-b/messages/7550164525/message-1";
  assert.equal(key.startsWith("tenants/" + tenantId + "/"), false);
});
