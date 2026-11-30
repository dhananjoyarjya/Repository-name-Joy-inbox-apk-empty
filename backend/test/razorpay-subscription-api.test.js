"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const repository = require("../src/awsRepository");
const razorpayPath = require.resolve("../src/razorpay");

function stubRepository(t, getRecord, writes) {
  const originalGet = repository.getNamedRecord;
  const originalSave = repository.saveNamedRecord;
  repository.getNamedRecord = getRecord;
  repository.saveNamedRecord = async (...args) => { writes.push(args); };
  t.after(() => {
    repository.getNamedRecord = originalGet;
    repository.saveNamedRecord = originalSave;
  });
  delete require.cache[razorpayPath];
  const razorpay = require(razorpayPath);
  t.after(() => { delete require.cache[razorpayPath]; });
  return razorpay;
}

function stubEnvironment(t) {
  const previous = {
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
    planId: process.env.RAZORPAY_PLAN_ID_PRO_MONTHLY
  };
  process.env.RAZORPAY_KEY_ID = "rzp_test_owner_key";
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  process.env.RAZORPAY_PLAN_ID_PRO_MONTHLY = "plan_pro_created_by_merchant";
  t.after(() => {
    for (const [key, value] of [
      ["RAZORPAY_KEY_ID", previous.keyId],
      ["RAZORPAY_KEY_SECRET", previous.keySecret],
      ["RAZORPAY_PLAN_ID_PRO_MONTHLY", previous.planId]
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("Razorpay subscription creation records the authenticated tenant and plan mapping", async (t) => {
  stubEnvironment(t);
  const writes = [];
  const { createSubscription } = stubRepository(t, async () => null, writes);
  const originalFetch = global.fetch;
  let request;
  global.fetch = async (url, options) => {
    request = { url: String(url), options };
    return new Response(JSON.stringify({ id: "sub_created_for_tenant" }), { status: 200 });
  };
  t.after(() => { global.fetch = originalFetch; });

  const result = await createSubscription("tenant-a", "pro");

  assert.equal(result.subscriptionId, "sub_created_for_tenant");
  assert.equal(request.url, "https://api.razorpay.com/v1/subscriptions");
  assert.equal(JSON.parse(request.options.body).plan_id, "plan_pro_created_by_merchant");
  assert.deepEqual(JSON.parse(request.options.body).notes, { tenantId: "tenant-a", planId: "pro" });
  assert.equal(writes[0][0], "tenant-a");
  assert.equal(writes[1][0], "RAZORPAY");
  assert.equal(writes[1][3].tenantId, "tenant-a");
});

test("Razorpay cancellation reads and updates only the authenticated tenant subscription", async (t) => {
  stubEnvironment(t);
  const writes = [];
  const current = {
    planId: "pro",
    status: "active",
    razorpaySubscriptionId: "sub_tenant_a"
  };
  const { cancelSubscription } = stubRepository(t, async (tenantId, kind) => {
    assert.equal(tenantId, "tenant-a");
    assert.equal(kind, "SUBSCRIPTION");
    return current;
  }, writes);
  const originalFetch = global.fetch;
  let request;
  global.fetch = async (url, options) => {
    request = { url: String(url), body: JSON.parse(options.body) };
    return new Response(JSON.stringify({ id: "sub_tenant_a", status: "active" }), { status: 200 });
  };
  t.after(() => { global.fetch = originalFetch; });

  const result = await cancelSubscription("tenant-a", false);

  assert.equal(request.url, "https://api.razorpay.com/v1/subscriptions/sub_tenant_a/cancel");
  assert.deepEqual(request.body, { cancel_at_cycle_end: 0 });
  assert.equal(writes[0][0], "tenant-a");
  assert.equal(writes[0][3].status, "cancelled");
  assert.equal(result.id, "sub_tenant_a");
});
