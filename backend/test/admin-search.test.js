"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const storage = require("../src/awsStorage");
const originalScanRecords = storage.scanRecords;
const cursor = { PK: "OWNER#tenant-a", SK: "WORKSPACE#profile" };
let scanCalls = 0;
storage.scanRecords = async (_filter, names, values, _limit, startKey) => {
  scanCalls += 1;
  assert.deepEqual(names, { "#entityType": "entityType" });
  assert.deepEqual(values, { ":workspace": "WORKSPACE" });
  if (!startKey) {
    return {
      items: [{ tenantId: "tenant-a", ownerEmail: "alice@example.com", name: "Alice", secretName: "must-not-leak" }],
      lastEvaluatedKey: cursor
    };
  }
  return {
    items: [{ tenantId: "tenant-b", ownerEmail: "bob@example.com", name: "Bob", secretName: "must-not-leak" }],
    lastEvaluatedKey: null
  };
};
delete require.cache[require.resolve("../src/billing")];
const { listCustomers } = require("../src/billing");

test("admin customer search is platform-owner-only", async () => {
  scanCalls = 0;
  await assert.rejects(
    () => listCustomers({ isPlatformOwner: false }, { query: "alice" }),
    (error) => error.statusCode === 403
  );
  assert.equal(scanCalls, 0);
});

test("admin customer search paginates, matches case-insensitively, and returns safe fields", async () => {
  scanCalls = 0;
  const result = await listCustomers({ isPlatformOwner: true }, { query: "BOB@EXAMPLE", limit: 1 });
  assert.equal(scanCalls, 2);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].tenantId, "tenant-b");
  assert.equal(result.items[0].ownerEmail, "bob@example.com");
  assert.equal("secretName" in result.items[0], false);
  assert.equal(result.lastEvaluatedKey, null);
});

test("admin customer search rejects overly long search strings", async () => {
  await assert.rejects(
    () => listCustomers({ isPlatformOwner: true }, { query: "x".repeat(201) }),
    (error) => error.statusCode === 400
  );
});

test.after(() => {
  storage.scanRecords = originalScanRecords;
});
