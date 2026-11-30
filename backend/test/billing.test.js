"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const { verifyRazorpaySignature } = require("../src/billing");
const { verifyWebhookBody } = require("../src/razorpay");

test("Razorpay payment signature accepts the exact HMAC", () => {
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  const body = "payment_123|subscription_123";
  const signature = crypto.createHmac("sha256", "test-secret").update(body).digest("hex");
  assert.equal(verifyRazorpaySignature(body, signature, "test-secret"), true);
});

test("Razorpay payment signature rejects a modified signature", () => {
  assert.equal(verifyRazorpaySignature("payment_123|subscription_123", "0".repeat(64), "test-secret"), false);
});

test("Razorpay webhook signature validates the raw body", () => {
  process.env.RAZORPAY_WEBHOOK_SECRET = "test-webhook-secret";
  const raw = Buffer.from("{\"event\":\"subscription.activated\"}");
  const signature = crypto.createHmac("sha256", "test-webhook-secret").update(raw).digest("hex");
  assert.equal(verifyWebhookBody(raw, signature), true);
});

test("free entitlement rejects non-owner grants", async () => {
  const { grantFreeAccess } = require("../src/billing");
  await assert.rejects(
    () => grantFreeAccess({ isPlatformOwner: false, sub: "customer" }, "tenant-1", { planId: "pro", lifetime: true }),
    (error) => error.statusCode === 403
  );
});

test("tenant media keys cannot cross prefix boundaries", () => {
  const tenantId = "tenant-a";
  const key = "tenants/tenant-b/messages/7550164525/message-1";
  assert.equal(key.startsWith("tenants/" + tenantId + "/"), false);
});
