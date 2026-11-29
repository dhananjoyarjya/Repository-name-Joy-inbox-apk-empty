const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkspaceChatStore } = require("../src/workspace-chat-store");

const workspaceA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const workspaceB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const sent = [];
const client = {
  async send(command) {
    sent.push(command);
    if (command.constructor.name === "GetCommand") return { Item: { PK: command.input.Key.PK } };
    if (command.constructor.name === "QueryCommand") return { Items: [{ messageId: "m1" }], LastEvaluatedKey: null };
    return {};
  }
};
const store = createWorkspaceChatStore({ client, tableName: "JoyInboxMessages" });

test("chat reads use a workspace-specific partition key", async () => {
  await store.getChat(workspaceA, "+919876543210");
  await store.getChat(workspaceB, "+919876543210");
  assert.notEqual(sent[0].input.Key.PK, sent[1].input.Key.PK);
  assert.equal(sent[0].input.ConsistentRead, true);
});

test("chat writes preserve workspace identity and create-only condition", async () => {
  const item = await store.putChat(workspaceA, "919876543210", { customerName: "Test" }, { createOnly: true });
  assert.equal(item.workspaceId, workspaceA);
  assert.equal(item.entityType, "WORKSPACE_CHAT");
  assert.match(item.PK, new RegExp(workspaceA));
  assert.match(sent.at(-1).input.ConditionExpression, /attribute_not_exists/);
});

test("message writes and paginated reads stay in workspace chat partition", async () => {
  const timestamp = new Date("2026-11-29T10:00:00.000Z");
  const item = await store.putMessage(workspaceA, "919876543210", { messageId: "wamid.1", timestamp });
  assert.equal(item.entityType, "WORKSPACE_MESSAGE");
  assert.equal(item.PK, \`WORKSPACE#\${workspaceA}#CHAT#919876543210\`);
  const page = await store.listMessages(workspaceA, "919876543210", { limit: 25 });
  assert.equal(page.items[0].messageId, "m1");
  assert.equal(sent.at(-1).input.ExpressionAttributeValues[":pk"], item.PK);
  assert.equal(sent.at(-1).input.Limit, 25);
});

test("store rejects invalid page sizes and table names", async () => {
  await assert.rejects(() => store.listMessages(workspaceA, "919876543210", { limit: 101 }));
  assert.throws(() => createWorkspaceChatStore({ client, tableName: "bad table" }));
});
