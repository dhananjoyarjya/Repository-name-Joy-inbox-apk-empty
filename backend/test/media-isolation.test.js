"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getSignedMediaUrl, deleteMessageMedia } = require("../src/media");

test("signed media URLs reject another tenant's S3 prefix", async () => {
  await assert.rejects(
    () => getSignedMediaUrl("tenants/tenant-b/messages/7550164525/message-1", "tenant-a"),
    /not authorized/
  );
});

test("legacy unscoped media is restricted to the platform-owner partition", async () => {
  await assert.rejects(
    () => getSignedMediaUrl("messages/7550164525/message-1", "tenant-a"),
    /legacy media/
  );
});

test("media deletion rejects foreign and legacy customer paths", async () => {
  await assert.rejects(
    () => deleteMessageMedia("tenants/tenant-b/messages/7550164525/message-1", "tenant-a"),
    /not authorized/
  );
  await assert.rejects(
    () => deleteMessageMedia("messages/7550164525/message-1", "tenant-a"),
    /legacy media/
  );
});
