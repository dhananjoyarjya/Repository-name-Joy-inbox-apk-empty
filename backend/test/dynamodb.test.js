const test = require("node:test");
const assert = require("node:assert/strict");
const { chatKey, messageKey, getTableName } = require("../src/dynamodb");

test("uses the existing JoyInboxMessages table by default", () => {
  const previous = process.env.DYNAMODB_TABLE;
  delete process.env.DYNAMODB_TABLE;
  assert.equal(getTableName(), "JoyInboxMessages");
  if (previous !== undefined) process.env.DYNAMODB_TABLE = previous;
});

test("builds stable chat partition keys", () => {
  assert.deepEqual(chatKey("+919876543210"), {
    PK: "CHAT#919876543210",
    SK: "META"
  });
});

test("builds ordered message sort keys", () => {
  const key = messageKey("919876543210", new Date("2026-11-28T10:00:00.000Z"), "wamid.123");
  assert.deepEqual(key, {
    PK: "CHAT#919876543210",
    SK: "MESSAGE#2026-11-28T10:00:00.000Z#wamid.123"
  });
});

test("rejects invalid chat and message identifiers", () => {
  assert.throws(() => chatKey("bad"), /valid chat ID/);
  assert.throws(() => messageKey("919876543210", new Date(), "bad id"), /valid message ID/);
});
