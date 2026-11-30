const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkspaceChatStore } = require("../src/workspace-chat-store");

const workspaceA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const workspaceB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const sent = [];
let messageQueryItems = [];
const client = {
  async send(command) {
    sent.push(command);
    if (command.constructor.name === "GetCommand") return { Item: { PK: command.input.Key.PK } };
    if (command.constructor.name === "QueryCommand") return { Items: command.input.FilterExpression ? messageQueryItems : [{ messageId: "m1" }], LastEvaluatedKey: null };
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
  assert.equal(item.PK, `WORKSPACE#${workspaceA}#CHAT#919876543210`);
  const page = await store.listMessages(workspaceA, "919876543210", { limit: 25 });
  assert.equal(page.items[0].messageId, "m1");
  assert.equal(sent.at(-1).input.ExpressionAttributeValues[":pk"], item.PK);
  assert.equal(sent.at(-1).input.Limit, 25);
});

test("store rejects invalid page sizes and table names", async () => {
  await assert.rejects(() => store.listMessages(workspaceA, "919876543210", { limit: 101 }));
  assert.throws(() => createWorkspaceChatStore({ client, tableName: "bad table" }));
});


test("workspace chat listing is partitioned by workspace", async () => {
  await store.listChats(workspaceA, { limit: 20 });
  const command = sent.at(-1);
  assert.equal(command.input.ExpressionAttributeValues[":pk"], `WORKSPACE#${workspaceA}#CHATS`);
  assert.equal(command.input.ExpressionAttributeValues[":prefix"], "CHAT#");
  assert.equal(command.input.Limit, 20);
});

test("inbound message transaction writes only to the selected workspace", async () => {
  const timestamp = new Date("2026-11-29T11:00:00.000Z");
  await store.saveIncomingMessage(workspaceB, "919876543210", {
    messageId: "wamid.inbound.1", timestamp, text: "hello", status: "received"
  }, { customerName: "Customer", lastMessage: "hello" });
  const transaction = sent.at(-1).input.TransactItems;
  assert.equal(transaction.length, 3);
  assert.equal(transaction[0].Put.Item.workspaceId, workspaceB);
  assert.equal(transaction[0].Put.Item.PK, `WORKSPACE#${workspaceB}#CHAT#919876543210`);
  assert.equal(transaction[1].Update.Key.PK, transaction[0].Put.Item.PK);
  assert.equal(transaction[2].Update.Key.PK, `WORKSPACE#${workspaceB}#CHATS`);
});

test("workspace outbound send claims are isolated and create-only", async () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const hash = "a".repeat(64);
  await store.claimSendRequest(workspaceA, "919876543210", id, hash);
  const command = sent.at(-1);
  assert.equal(command.constructor.name, "PutCommand");
  assert.equal(command.input.Item.PK, "WORKSPACE#" + workspaceA + "#CHAT#919876543210");
  assert.equal(command.input.Item.SK, "SEND#" + id);
  assert.equal(command.input.Item.workspaceId, workspaceA);
  assert.match(command.input.ConditionExpression, /attribute_not_exists/);
  await store.claimSendRequest(workspaceB, "919876543210", id, hash);
  assert.notEqual(sent.at(-1).input.Item.PK, command.input.Item.PK);
});


test("contacts are stored and listed in separate workspace partitions", async () => {
  await store.upsertContact(workspaceA, "+919876543210", "A contact", { email: "a@example.com", source: "local" });
  const put = sent.at(-1);
  assert.equal(put.input.Item.PK, `WORKSPACE#${workspaceA}#CONTACTS`);
  assert.equal(put.input.Item.SK, "CONTACT#919876543210");
  assert.equal(put.input.Item.workspaceId, workspaceA);
  await store.upsertContact(workspaceB, "+919876543210", "B contact");
  assert.notEqual(sent.at(-1).input.Item.PK, put.input.Item.PK);
  await store.listContacts(workspaceA, { limit: 25 });
  assert.equal(sent.at(-1).input.ExpressionAttributeValues[":pk"], `WORKSPACE#${workspaceA}#CONTACTS`);
  assert.equal(sent.at(-1).input.Limit, 25);
});

test("contact deletion uses the selected workspace partition", async () => {
  await store.deleteContact(workspaceB, "919876543210");
  assert.deepEqual(sent.at(-1).input.Key, {
    PK: `WORKSPACE#${workspaceB}#CONTACTS`, SK: "CONTACT#919876543210"
  });
});


test("Quick Replies are isolated to each workspace", async () => {
  const reply = await store.saveQuickReply(workspaceA, { title: "Hello", shortcut: "hi", message: "Hello there" });
  assert.equal(reply.PK, `WORKSPACE#${workspaceA}#QUICK_REPLIES`);
  assert.equal(reply.SK, `QUICK_REPLY#${reply.id}`);
  assert.equal(reply.workspaceId, workspaceA);
  await store.saveQuickReply(workspaceB, { id: reply.id, title: "Other", shortcut: "other", message: "Other workspace" });
  assert.notEqual(sent.at(-1).input.Item.PK, reply.PK);
  await store.listQuickReplies(workspaceA, { limit: 20 });
  assert.equal(sent.at(-1).input.ExpressionAttributeValues[":pk"], `WORKSPACE#${workspaceA}#QUICK_REPLIES`);
  await store.deleteQuickReply(workspaceB, reply.id);
  assert.deepEqual(sent.at(-1).input.Key, { PK: `WORKSPACE#${workspaceB}#QUICK_REPLIES`, SK: `QUICK_REPLY#${reply.id}` });
});


test("chat state updates require and retain the matching workspace index", async () => {
  await store.updateChatState(workspaceA, "919876543210", { pinned: true, archived: false, unreadCount: 0 });
  const update = sent.at(-1).input;
  assert.deepEqual(update.Key, { PK: `WORKSPACE#${workspaceA}#CHATS`, SK: "CHAT#919876543210" });
  assert.match(update.ConditionExpression, /workspaceId = :workspace/);
  assert.equal(update.ExpressionAttributeValues[":workspace"], workspaceA);
  assert.equal(update.ExpressionAttributeValues[":pinned"], true);
});


test("message pin updates are scoped to the workspace message record", async () => {
  sent.length = 0;
  messageQueryItems = [{ PK: `WORKSPACE#${workspaceA}#CHAT#919876543210`, SK: "MESSAGE#2026-11-30T00:00:00.000Z#msg1", messageId: "msg1", workspaceId: workspaceA, entityType: "WORKSPACE_MESSAGE" }];
  const updated = await store.updateMessageState(workspaceA, "919876543210", "msg1", true);
  assert.equal(updated, true);
  assert.equal(sent.at(-1).input.ExpressionAttributeValues[":workspace"], workspaceA);
  assert.equal(sent.at(-1).input.ExpressionAttributeValues[":pinned"], true);
});
