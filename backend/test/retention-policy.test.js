"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const storage = require("../src/awsStorage");
const retentionPolicyPath = require.resolve("../src/retentionPolicy");
const originalGetRecord = storage.getRecord;
const records = new Map();
storage.getRecord = async (partition, sortKey) => records.get(`${partition}:${sortKey}`) || null;
delete require.cache[retentionPolicyPath];
const { getExpiryEpoch, getTenantRetentionDays } = require(retentionPolicyPath);
const { backfillRetention } = require("../scripts/backfill-retention");

test.after(() => {
  storage.getRecord = originalGetRecord;
  delete require.cache[retentionPolicyPath];
});

test("tenant retention follows its active entitlement or subscription plan", async () => {
  records.set("OWNER#trial-tenant:SUBSCRIPTION#current", { planId: "starter", status: "trialing" });
  records.set("OWNER#entitled-tenant:SUBSCRIPTION#current", { planId: "lite" });
  records.set("OWNER#entitled-tenant:ENTITLEMENT#current", {
    planId: "pro",
    status: "active",
    expiresAt: null
  });
  records.set("OWNER#expired-entitlement:SUBSCRIPTION#current", { planId: "lite" });
  records.set("OWNER#expired-entitlement:ENTITLEMENT#current", {
    planId: "pro",
    status: "active",
    expiresAt: "2000-01-01T00:00:00.000Z"
  });

  assert.equal(await getTenantRetentionDays("trial-tenant"), 180);
  assert.equal(await getTenantRetentionDays("entitled-tenant"), 365);
  assert.equal(await getTenantRetentionDays("expired-entitlement"), 90);
});

test("retention expiry is an integer DynamoDB TTL epoch", () => {
  assert.equal(getExpiryEpoch("2026-01-01T00:00:00.000Z", 90), 1767225600 + 90 * 86400);
  assert.throws(() => getExpiryEpoch("not-a-date", 90), /valid retention timestamp/);
  assert.throws(() => getExpiryEpoch("2026-01-01T00:00:00.000Z", 0), /positive retention duration/);
});

test("retention backfill defaults to dry-run and only writes when explicitly applied", async () => {
  const items = [{
    PK: "OWNER#tenant-a",
    SK: "MESSAGE#14155550123#2026-01-01T00:00:00.000Z#message-a",
    entityType: "MESSAGE",
    timestamp: "2026-01-01T00:00:00.000Z",
    mediaStoragePath: "tenants/tenant-a/messages/14155550123/message-a"
  }];
  const scan = async () => ({ items, lastEvaluatedKey: null });
  const updates = [];
  const tags = [];
  const dependencies = {
    scan,
    update: async (...args) => updates.push(args),
    tagMedia: async (...args) => tags.push(args),
    getRetentionDays: async () => 180
  };

  const dryRun = await backfillRetention(dependencies);
  assert.equal(dryRun.mode, "dry-run");
  assert.equal(dryRun.ttlPlanned, 1);
  assert.equal(dryRun.mediaPlanned, 1);
  assert.equal(updates.length, 0);
  assert.equal(tags.length, 0);

  const applied = await backfillRetention({ ...dependencies, apply: true });
  assert.equal(applied.mode, "apply");
  assert.equal(updates.length, 1);
  assert.equal(updates[0][2].expiresAtEpoch, getExpiryEpoch(items[0].timestamp, 180));
  assert.deepEqual(tags, [[items[0].mediaStoragePath, 180]]);
});
