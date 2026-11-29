const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeWorkspaceId,
  normalizeChatId,
  workspaceChatKey,
  workspaceMessageKey,
  workspaceOwnerIndexKey
} = require("../src/workspace-keys");

const workspaceA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const workspaceB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const phone = "+919876543210";
const time = new Date("2026-11-29T10:00:00.000Z");

test("workspace chat keys include the workspace and normalized phone", () => {
  assert.deepEqual(workspaceChatKey(workspaceA, phone), {
    PK: `WORKSPACE#${workspaceA}#CHAT#919876543210`,
    SK: "META"
  });
});

test("same phone number is isolated into different workspace partitions", () => {
  const keyA = workspaceChatKey(workspaceA, phone);
  const keyB = workspaceChatKey(workspaceB, phone);
  assert.notEqual(keyA.PK, keyB.PK);
  assert.equal(keyA.PK.endsWith("919876543210"), true);
  assert.equal(keyB.PK.endsWith("919876543210"), true);
});

test("message keys stay inside the matching workspace chat partition", () => {
  const key = workspaceMessageKey(workspaceA, phone, time, "wamid.abc123");
  assert.equal(key.PK, workspaceChatKey(workspaceA, phone).PK);
  assert.equal(key.SK, "MESSAGE#2026-11-29T10:00:00.000Z#wamid.abc123");
});

test("workspace chat indexes are scoped by workspace", () => {
  assert.notDeepEqual(
    workspaceOwnerIndexKey(workspaceA, phone),
    workspaceOwnerIndexKey(workspaceB, phone)
  );
});

test("workspace key builders reject malformed identifiers", () => {
  assert.throws(() => normalizeWorkspaceId("workspace-a"));
  assert.throws(() => normalizeChatId("not-a-phone"));
  assert.throws(() => workspaceMessageKey(workspaceA, phone, "not-a-date", "wamid.1"));
  assert.throws(() => workspaceMessageKey(workspaceA, phone, time, "bad message id"));
});
