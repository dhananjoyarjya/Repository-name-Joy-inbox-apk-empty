const {
  GetCommand, PutCommand, QueryCommand, UpdateCommand, TransactWriteCommand
} = require("@aws-sdk/lib-dynamodb");
const {
  workspaceChatKey, workspaceMessageKey, workspaceOwnerIndexKey
} = require("./workspace-keys");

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
    async getMessage(workspaceId, chatId, messageId) {
      const key = workspaceChatKey(workspaceId, chatId);
      let cursor;
      do {
        const result = await client.send(new QueryCommand({
          TableName: table,
          KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
          FilterExpression: "messageId = :messageId",
          ExpressionAttributeValues: { ":pk": key.PK, ":prefix": "MESSAGE#", ":messageId": messageId },
          ...(cursor ? { ExclusiveStartKey: cursor } : {})
        }));
        const match = (result.Items || []).find(item => item.messageId === messageId);
        if (match) return match;
        cursor = result.LastEvaluatedKey;
      } while (cursor);
      return null;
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
    },
    async listChats(workspaceId, { limit = 50, nextKey } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new Error("Chat page limit must be between 1 and 100.");
      }
      const key = workspaceOwnerIndexKey(workspaceId, "000000000000");
      const result = await client.send(new QueryCommand({
        TableName: table,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: { ":pk": key.PK, ":prefix": "CHAT#" },
        ScanIndexForward: false, Limit: limit,
        ...(nextKey ? { ExclusiveStartKey: nextKey } : {})
      }));
      return { items: result.Items || [], nextKey: result.LastEvaluatedKey || null };
    },
    async upsertChatIndex(workspaceId, chatId, attributes = {}) {
      const key = workspaceOwnerIndexKey(workspaceId, chatId);
      const now = new Date().toISOString();
      const names = { "#name": "customerName" };
      const values = {
        ":type": "WORKSPACE_CHAT_INDEX", ":workspace": workspaceId,
        ":chatId": String(chatId).replace(/^\+/, ""),
        ":phone": attributes.customerPhone || String(chatId),
        ":name": attributes.customerName || String(chatId),
        ":last": String(attributes.lastMessage || ""),
        ":at": attributes.lastMessageAt || now,
        ":direction": attributes.lastMessageDirection || "incoming",
        ":now": now, ":one": 1
      };
      await client.send(new UpdateCommand({
        TableName: table, Key: key,
        UpdateExpression: "SET entityType = :type, workspaceId = :workspace, chatId = :chatId, customerPhone = :phone, #name = :name, lastMessage = :last, lastMessageAt = :at, lastMessageDirection = :direction, updatedAt = :now ADD unreadCount :one",
        ExpressionAttributeNames: names, ExpressionAttributeValues: values
      }));
    },
    async saveIncomingMessage(workspaceId, chatId, message, chat = {}) {
      const timestamp = message.timestamp instanceof Date ? message.timestamp : new Date(message.timestamp);
      const item = {
        ...message, ...workspaceMessageKey(workspaceId, chatId, timestamp, message.messageId),
        entityType: "WORKSPACE_MESSAGE", workspaceId,
        chatId: String(chatId).replace(/^\+/, ""), timestamp: timestamp.toISOString()
      };
      const now = new Date().toISOString();
      const chatKey = workspaceChatKey(workspaceId, chatId);
      const indexKey = workspaceOwnerIndexKey(workspaceId, chatId);
      try {
        await client.send(new TransactWriteCommand({
          TransactItems: [
            { Put: { TableName: table, Item: item,
              ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)" } },
            { Update: { TableName: table, Key: chatKey,
              UpdateExpression: "SET entityType = :type, workspaceId = :workspace, chatId = :chatId, customerPhone = :phone, customerName = :name, lastMessage = :last, lastMessageAt = :at, lastMessageDirection = :direction, updatedAt = :now ADD unreadCount :one",
              ExpressionAttributeValues: {
                ":type": "WORKSPACE_CHAT", ":workspace": workspaceId,
                ":chatId": String(chatId).replace(/^\+/, ""), ":phone": chat.customerPhone || String(chatId),
                ":name": chat.customerName || String(chatId), ":last": String(chat.lastMessage || message.text || ""),
                ":at": timestamp.toISOString(), ":direction": "incoming", ":now": now, ":one": 1
              } } },
            { Update: { TableName: table, Key: indexKey,
              UpdateExpression: "SET entityType = :type, workspaceId = :workspace, chatId = :chatId, customerPhone = :phone, customerName = :name, lastMessage = :last, lastMessageAt = :at, lastMessageDirection = :direction, updatedAt = :now ADD unreadCount :one",
              ExpressionAttributeValues: {
                ":type": "WORKSPACE_CHAT_INDEX", ":workspace": workspaceId,
                ":chatId": String(chatId).replace(/^\+/, ""), ":phone": chat.customerPhone || String(chatId),
                ":name": chat.customerName || String(chatId), ":last": String(chat.lastMessage || message.text || ""),
                ":at": timestamp.toISOString(), ":direction": "incoming", ":now": now, ":one": 1
              } } }
          ]
        }));
        return true;
      } catch (error) {
        if (error.name !== "TransactionCanceledException" && error.name !== "ConditionalCheckFailedException") throw error;
        const existing = await this.getMessage(workspaceId, chatId, message.messageId);
        if (existing) return false;
        throw error;
      }
    },
    async updateMessageStatus(workspaceId, chatId, messageId, nextStatus) {
      const message = await this.getMessage(workspaceId, chatId, messageId);
      if (!message) return false;
      const rank = { failed: 0, sent: 1, delivered: 2, read: 3, received: 4 };
      if (!(nextStatus in rank) || rank[nextStatus] <= (rank[message.status] ?? -1)) return false;
      await client.send(new UpdateCommand({
        TableName: table, Key: { PK: message.PK, SK: message.SK },
        UpdateExpression: "SET #status = :status, statusUpdatedAt = :updatedAt",
        ConditionExpression: "#status = :previousStatus",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":status": nextStatus, ":previousStatus": message.status, ":updatedAt": new Date().toISOString()
        }
      }));
      return true;
    }
  };
}

module.exports = { createWorkspaceChatStore, validateTableName };
