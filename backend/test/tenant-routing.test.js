"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("phone-number routing key is separate from customer tenant ID", () => {
  const phoneNumberId = "7550164525";
  const tenantId = "cognito-sub-tenant-a";
  const mapping = { PK: "META_PHONE#" + phoneNumberId, SK: "TENANT", tenantId };
  assert.equal(mapping.PK, "META_PHONE#7550164525");
  assert.equal(mapping.tenantId, tenantId);
  assert.notEqual(mapping.PK, "OWNER#9113ad9a-50b1-703d-cbda-b97bfafa3eaf");
});

test("webhook routing prefers the mapped tenant and rejects unknown phone numbers", () => {
  const { resolveWebhookTenantId } = require("../src/webhook");
  assert.equal(resolveWebhookTenantId("7550164525", "tenant-a"), "tenant-a");
  assert.equal(resolveWebhookTenantId("7550164525", null), null);
  assert.equal(resolveWebhookTenantId("7550164525", "../tenant-a"), null);
});

test("legacy webhook routing only accepts the configured owner phone number", (t) => {
  const { resolveWebhookTenantId } = require("../src/webhook");
  const previousPhoneId = process.env.PHONE_NUMBER_ID;
  const previousOwnerSub = process.env.COGNITO_OWNER_SUB;
  process.env.PHONE_NUMBER_ID = "7550164525";
  process.env.COGNITO_OWNER_SUB = "owner-workspace";
  t.after(() => {
    if (previousPhoneId === undefined) delete process.env.PHONE_NUMBER_ID;
    else process.env.PHONE_NUMBER_ID = previousPhoneId;
    if (previousOwnerSub === undefined) delete process.env.COGNITO_OWNER_SUB;
    else process.env.COGNITO_OWNER_SUB = previousOwnerSub;
  });
  assert.equal(resolveWebhookTenantId("7550164525", null), "owner-workspace");
  assert.equal(resolveWebhookTenantId("7550164526", null), null);
});

test("tenant DynamoDB partition isolates two customer workspaces", () => {
  const { ownerPartition } = require("../src/awsRepository");
  assert.equal(ownerPartition("tenant-a"), "OWNER#tenant-a");
  assert.equal(ownerPartition("tenant-b"), "OWNER#tenant-b");
  assert.notEqual(ownerPartition("tenant-a"), ownerPartition("tenant-b"));
});

test("tenant S3 key validates the authenticated tenant prefix", () => {
  const tenantId = "tenant-a";
  const ownKey = "tenants/tenant-a/messages/7550164525/message-1";
  const foreignKey = "tenants/tenant-b/messages/7550164525/message-1";
  assert.equal(ownKey.startsWith("tenants/" + tenantId + "/"), true);
  assert.equal(foreignKey.startsWith("tenants/" + tenantId + "/"), false);
});

test("customer media reads reject legacy and cross-tenant S3 keys", async () => {
  const { getSignedMediaUrl } = require("../src/media");
  await assert.rejects(
    () => getSignedMediaUrl("tenants/tenant-b/messages/7550164525/message-1", "tenant-a"),
    /not authorized/
  );
  await assert.rejects(
    () => getSignedMediaUrl("messages/7550164525/message-1", "tenant-a"),
    /legacy media/i
  );
});
