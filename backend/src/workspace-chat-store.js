const { GetCommand, PutCommand, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const { workspaceChatKey, workspaceMessageKey } = require("./workspace-keys");

function validateTableName(tableName) {
  if (typeof tableName !== "string" || !/^[A-Za-z0-9_.-]{3,255}$/.test(tableName)) {
    throw new Error("A valid DynamoDB table name is required.");
  }
  return tableName;
}

function createWorkspaceChatStore({ client, tableName }) {
  if (!client || typeof client.send !== "function") throw new Error("A DynamoDB document client is required.");
  const table = validateTableName(tableName);
  return {
    async getChat(workspaceId, chatId) {
      const result = await client.send(new GetCommand({
        TableName: table, Key: workspaceChatKey(workspaceId, chatId), ConsistentRead: true
      }));
      return result.Item || null;
    },
    async putChat(workspaceId, chatId, attributes, { createOnly = false } = {}) {
      if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) {
        throw new Error("Chat attributes must be an object.");
      }
      const item = {
        ...attributes, ...workspaceChatKey(workspaceId, chatId),
        entityType: "WORKSPACE_CHAT", workspaceId,
        chatId: String(chatId).replace(/^\+/, ""), updatedAt: new Date().toISOString()
      };
      await client.send(new PutCommand({
        TableName: table, Item: item,
        ...(createOnly ? { ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)" } : {})
      }));
      return item;
    },
    async putMessage(workspaceId, chatId, message, { createOnly = false } = {}) {
      if (!message || typeof message !== "object" || Array.isArray(message)) {
        throw new Error("Message attributes must be an object.");
      }
      const timestamp = message.timestamp instanceof Date ? message.timestamp : new Date(message.timestamp);
      const key = workspaceMessageKey(workspaceId, chatId, timestamp, message.messageId);
      const item = {
        ...message, ...key, entityType: "WORKSPACE_MESSAGE", workspaceId,
        chatId: String(chatId).replace(/^\+/, ""), timestamp: timestamp.toISOString()
      };
      await client.send(new PutCommand({
        TableName: table, Item: item,
        ...(createOnly ? { ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)" } : {})
      }));
      return item;
    },
    async listMessages(workspaceId, chatId, { limit = 50, nextKey } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new Error("Message page limit must be between 1 and 100.");
      }
      const key = workspaceChatKey(workspaceId, chatId);
      const result = await client.send(new QueryCommand({
        TableName: table,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: { ":pk": key.PK, ":prefix": "MESSAGE#" },
        ScanIndexForward: false, Limit: limit,
        ...(nextKey ? { ExclusiveStartKey: nextKey } : {})
      }));
      return { items: result.Items || [], nextKey: result.LastEvaluatedKey || null };
    }
  };
}

module.exports = { createWorkspaceChatStore, validateTableName };
