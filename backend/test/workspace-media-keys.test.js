const test = require("node:test");
const assert = require("node:assert/strict");
const { workspaceMessageMediaKey } = require("../src/workspace-media-keys");

const workspaceA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const workspaceB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

test("S3 message media keys include workspace, chat and message identity", () => {
  assert.equal(
    workspaceMessageMediaKey(workspaceA, "+919876543210", "wamid_123"),
    `workspaces/${workspaceA}/messages/919876543210/wamid_123`
  );
});

test("the same chat and message IDs cannot collide across workspaces", () => {
  assert.notEqual(
    workspaceMessageMediaKey(workspaceA, "919876543210", "media_1"),
    workspaceMessageMediaKey(workspaceB, "919876543210", "media_1")
  );
});

test("media key builder rejects unsafe workspace, chat and message IDs", () => {
  assert.throws(() => workspaceMessageMediaKey("../workspace", "919876543210", "m1"));
  assert.throws(() => workspaceMessageMediaKey(workspaceA, "bad-phone", "m1"));
  assert.throws(() => workspaceMessageMediaKey(workspaceA, "919876543210", "../m1"));
});
