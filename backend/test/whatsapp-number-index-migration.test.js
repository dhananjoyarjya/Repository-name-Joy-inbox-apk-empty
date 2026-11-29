const test = require("node:test");
const assert = require("node:assert/strict");
const { buildIndexItem } = require("../scripts/backfill-whatsapp-number-index");

test("backfill builds a tenant-scoped index item without copying credential secrets", () => {
  const item = buildIndexItem({
    entityType: "WHATSAPP_NUMBER",
    phoneNumberId: "123456789012345",
    workspaceId: "0123456789abcdef0123456789abcdef",
    businessAccountId: "987654321012345",
    credentialSecretArn: "arn:aws:secretsmanager:ap-south-1:123456789012:secret:joyinbox/wa/example",
    status: "active",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z"
  });
  assert.deepEqual(item, {
    PK: "WORKSPACE#0123456789abcdef0123456789abcdef#WHATSAPP_NUMBERS",
    SK: "NUMBER#123456789012345",
    entityType: "WHATSAPP_NUMBER_INDEX",
    phoneNumberId: "123456789012345",
    workspaceId: "0123456789abcdef0123456789abcdef",
    businessAccountId: "987654321012345",
    status: "active",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z"
  });
  assert.equal(Object.hasOwn(item, "credentialSecretArn"), false);
});

test("backfill ignores non-registry items and refuses malformed tenant records", () => {
  assert.equal(buildIndexItem({ entityType: "WORKSPACE" }), null);
  assert.throws(() => buildIndexItem({
    entityType: "WHATSAPP_NUMBER",
    phoneNumberId: "123456789012345",
    workspaceId: "bad",
    status: "active"
  }), /workspaceId/);
  assert.throws(() => buildIndexItem({
    entityType: "WHATSAPP_NUMBER",
    phoneNumberId: "123456789012345",
    workspaceId: "0123456789abcdef0123456789abcdef",
    status: "unknown"
  }), /status/);
});
