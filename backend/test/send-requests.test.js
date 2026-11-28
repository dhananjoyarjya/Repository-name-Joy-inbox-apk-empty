const test = require("node:test");
const assert = require("node:assert/strict");
const { sendRequestKey } = require("../src/dynamodb");

test("send request idempotency keys share the chat partition", () => {
  assert.deepEqual(sendRequestKey("919876543210", "123e4567-e89b-42d3-a456-426614174000"), {
    PK: "CHAT#919876543210",
    SK: "SEND#123e4567-e89b-42d3-a456-426614174000"
  });
});

test("send request keys reject malformed chat IDs", () => {
  assert.throws(
    () => sendRequestKey("not-a-phone", "123e4567-e89b-42d3-a456-426614174000"),
    /valid chat ID/
  );
});

test("send request keys reject malformed client message IDs", () => {
  assert.throws(
    () => sendRequestKey("919876543210", "request-1"),
    /valid client message ID/
  );
});
