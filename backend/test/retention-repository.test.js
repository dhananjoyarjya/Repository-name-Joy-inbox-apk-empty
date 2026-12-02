"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const storage = require("../src/awsStorage");
const retentionPolicy = require("../src/retentionPolicy");
const repositoryPath = require.resolve("../src/awsRepository");
const originalGetRecord = storage.getRecord;
const originalPutRecord = storage.putRecord;
const originalGetRetentionDays = retentionPolicy.getTenantRetentionDays;
const writes = [];
storage.getRecord = async () => null;
storage.putRecord = async (item) => writes.push(item);
retentionPolicy.getTenantRetentionDays = async () => 90;
delete require.cache[repositoryPath];
const repository = require(repositoryPath);
const { getExpiryEpoch } = retentionPolicy;

test.after(() => {
  storage.getRecord = originalGetRecord;
  storage.putRecord = originalPutRecord;
  retentionPolicy.getTenantRetentionDays = originalGetRetentionDays;
  delete require.cache[repositoryPath];
});

test("message, chat, note, and deletion-marker writes include their retention expiry", async () => {
  const timestamp = "2026-01-01T00:00:00.000Z";
  await repository.saveMessage("tenant-a", "14155550123", { messageId: "message-1", timestamp });
  await repository.saveChat("tenant-a", "14155550123", { lastMessageAt: timestamp });
  await repository.saveNamedRecord("tenant-a", "NOTE", "note-1", { createdAt: timestamp, text: "private" });
  await repository.markChatDeleted("tenant-a", "14155550123", { deletedAt: timestamp, deleting: true });

  assert.equal(writes.length, 4);
  assert.ok(writes.every((item) => item.expiresAtEpoch === getExpiryEpoch(timestamp, 90)));
  assert.deepEqual(writes.map((item) => item.entityType), ["MESSAGE", "CHAT", "NOTE", "DELETED_CHAT"]);
});
