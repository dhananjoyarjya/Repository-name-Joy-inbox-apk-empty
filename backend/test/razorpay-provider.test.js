"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Module = require("node:module");

const records = new Map();
const writes = [];

function recordKey(ownerId, kind, id) {
  return `${ownerId}:${kind}:${id}`;
}

const repositoryFilename = require.resolve("../src/awsRepository");
const repositoryMock = new Module(repositoryFilename);
repositoryMock.filename = repositoryFilename;
repositoryMock.loaded = true;
repositoryMock.exports = {
  getNamedRecord: async (ownerId, kind, id) => records.get(recordKey(ownerId, kind, id)) || null,
  saveNamedRecord: async (ownerId, kind, id, fields) => {
    const record = { ...fields, id };
    records.set(recordKey(ownerId, kind, id), record);
    writes.push({ ownerId, kind, id, record });
    return record;
  },
  createNamedRecordIfAbsent: async (ownerId, kind, id, fields) => {
    const key = recordKey(ownerId, kind, id);
    if (records.has(key)) return false;
    const record = { ...fields, id };
    records.set(key, record);
    writes.push({ ownerId, kind, id, record });
    return true;
  }
};
require.cache[repositoryFilename] = repositoryMock;

const {
  verifyCheckoutWithRazorpay,
  createSubscription,
  cancelSubscription,
  processVerifiedWebhook
} = require("../src/razorpay");

function response(payload, ok = true) {
  return { ok, json: async () => payload };
}

test("Razorpay checkout verifies provider-side subscription and captured payment", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  process.env.RAZORPAY_KEY_ID = "rzp_test_id";
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return url.includes("/subscriptions/")
      ? response({ id: "sub_provider_1" })
      : response({ id: "pay_provider_1", subscription_id: "sub_provider_1", status: "captured" });
  };

  const result = await verifyCheckoutWithRazorpay("sub_provider_1", "pay_provider_1");
  assert.equal(result.subscription.id, "sub_provider_1");
  assert.equal(result.payment.status, "captured");
  assert.equal(calls.length, 2);
  assert.ok(calls.every(({ options }) => options.headers.Authorization === "Basic " + Buffer.from("rzp_test_id:test-secret").toString("base64")));

  global.fetch = async (url) => url.includes("/subscriptions/")
    ? response({ id: "sub_provider_1" })
    : response({ id: "pay_provider_2", subscription_id: "sub_other", status: "captured" });
  await assert.rejects(
    () => verifyCheckoutWithRazorpay("sub_provider_1", "pay_provider_2"),
    (error) => error.statusCode === 402
  );
});

test("Razorpay subscription creation uses configured plan and tenant notes", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  records.clear();
  writes.length = 0;
  process.env.RAZORPAY_KEY_ID = "rzp_test_id";
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  process.env.RAZORPAY_PLAN_ID_PRO_MONTHLY = "plan_test_owner_configured";
  let request;
  global.fetch = async (_url, options) => {
    request = options;
    return response({ id: "sub_created_1" });
  };

  const created = await createSubscription("tenant-a", "pro");
  const payload = JSON.parse(request.body);
  assert.equal(created.subscriptionId, "sub_created_1");
  assert.equal(payload.plan_id, "plan_test_owner_configured");
  assert.deepEqual(payload.notes, { tenantId: "tenant-a", planId: "pro" });
  assert.ok(writes.some((write) => write.ownerId === "tenant-a" && write.kind === "SUBSCRIPTION"));
});

test("Razorpay cancellation requests the selected cycle behavior", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  records.clear();
  writes.length = 0;
  records.set(recordKey("tenant-b", "SUBSCRIPTION", "current"), {
    razorpaySubscriptionId: "sub_cancel_1",
    status: "active"
  });
  process.env.RAZORPAY_KEY_ID = "rzp_test_id";
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  let request;
  global.fetch = async (_url, options) => {
    request = options;
    return response({ id: "sub_cancel_1", status: "cancelled" });
  };

  await cancelSubscription("tenant-b", false);
  assert.deepEqual(JSON.parse(request.body), { cancel_at_cycle_end: 0 });
  assert.equal(records.get(recordKey("tenant-b", "SUBSCRIPTION", "current")).status, "cancelled");
});

test("Razorpay webhook processing stores tenant subscription and payment once", async () => {
  records.clear();
  writes.length = 0;
  process.env.RAZORPAY_WEBHOOK_SECRET = "webhook-test-secret";
  records.set(recordKey("tenant-c", "SUBSCRIPTION", "current"), {
    planId: "pro",
    status: "pending",
    razorpaySubscriptionId: "sub_webhook_1"
  });
  const payload = {
    id: "evt_provider_1",
    event: "subscription.charged",
    payload: {
      subscription: { entity: { id: "sub_webhook_1", notes: { tenantId: "tenant-c", planId: "pro" } } },
      payment: { entity: { id: "pay_webhook_1", subscription_id: "sub_webhook_1", status: "captured", amount: 1000, currency: "INR" } }
    }
  };
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = crypto.createHmac("sha256", "webhook-test-secret").update(rawBody).digest("hex");

  const result = await processVerifiedWebhook(rawBody, signature, "evt_provider_1");
  assert.equal(result.duplicate, false);
  assert.ok(writes.some((write) => write.ownerId === "tenant-c" && write.kind === "SUBSCRIPTION"));
  assert.ok(writes.some((write) => write.ownerId === "tenant-c" && write.kind === "PAYMENT" && write.id === "pay_webhook_1"));
  assert.ok(writes.some((write) => write.ownerId === "RAZORPAY" && write.kind === "RAZORPAY_EVENT"));

  const writeCount = writes.length;
  const duplicate = await processVerifiedWebhook(rawBody, signature, "evt_provider_1");
  assert.equal(duplicate.duplicate, true);
  assert.equal(writes.length, writeCount);
});
