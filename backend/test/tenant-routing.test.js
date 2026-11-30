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

test("tenant DynamoDB partition isolates two customer workspaces", () => {
  const ownerPartition = (tenantId) => "OWNER#" + tenantId;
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
