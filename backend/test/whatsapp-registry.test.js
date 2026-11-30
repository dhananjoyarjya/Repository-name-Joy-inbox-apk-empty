const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizePhoneNumberId,
  normalizeWorkspaceId,
  whatsappNumberKey,
  workspaceWhatsAppIndexKey,
  buildWhatsAppNumberRecord
} = require("../src/whatsapp-registry");

const phoneNumberId = "123456789012345";
const workspaceId = "0123456789abcdef0123456789abcdef";

test("Meta phone number IDs map to a dedicated DynamoDB registry key", () => {
  assert.deepEqual(whatsappNumberKey(phoneNumberId), {
    PK: `WHATSAPP_NUMBER#${phoneNumberId}`,
    SK: "PROFILE"
  });
});

test("registry records bind one Meta number to one validated workspace", () => {
  const record = buildWhatsAppNumberRecord({
    phoneNumberId,
    workspaceId,
    businessAccountId: "987654321012345",
    credentialSecretArn: "arn:aws:secretsmanager:ap-south-1:123456789012:secret:joyinbox/wa/example"
  });
  assert.equal(record.entityType, "WHATSAPP_NUMBER");
  assert.equal(record.workspaceId, workspaceId);
  assert.equal(record.status, "active");
  assert.equal(record.credentialSecretArn.startsWith("arn:aws:secretsmanager:"), true);
  assert.equal(Object.hasOwn(record, "accessToken"), false);
});

test("registry rejects malformed Meta IDs and workspace IDs", () => {
  assert.throws(() => normalizePhoneNumberId("abc123"));
  assert.throws(() => normalizePhoneNumberId("123"));
  assert.equal(normalizePhoneNumberId(phoneNumberId), phoneNumberId);
  assert.throws(() => normalizeWorkspaceId("../workspace"));
  assert.throws(() => buildWhatsAppNumberRecord({
    phoneNumberId,
    workspaceId,
    credentialSecretArn: "plain-text-token"
  }), /Secrets Manager/);
  assert.throws(() => buildWhatsAppNumberRecord({
    phoneNumberId, workspaceId
  }), /requires a Secrets Manager credential ARN/);
});

test("registry rejects invalid status and business account IDs", () => {
  assert.throws(() => buildWhatsAppNumberRecord({
    phoneNumberId, workspaceId, status: "deleted"
  }), /status/);
  assert.throws(() => buildWhatsAppNumberRecord({
    phoneNumberId, workspaceId, businessAccountId: "not-an-id"
  }), /business_account_id/);
});


test("workspace WhatsApp number index is partitioned by workspace", () => {
  assert.deepEqual(workspaceWhatsAppIndexKey(workspaceId, phoneNumberId), {
    PK: `WORKSPACE#${workspaceId}#WHATSAPP_NUMBERS`,
    SK: `NUMBER#${phoneNumberId}`
  });
  assert.notEqual(
    workspaceWhatsAppIndexKey(workspaceId, phoneNumberId).PK,
    workspaceWhatsAppIndexKey("1123456789abcdef0123456789abcdef", phoneNumberId).PK
  );
});
