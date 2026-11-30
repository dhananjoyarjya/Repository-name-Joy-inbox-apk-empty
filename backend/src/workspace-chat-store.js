const {
  GetCommand, PutCommand, QueryCommand, UpdateCommand, TransactWriteCommand, DeleteCommand, BatchWriteCommand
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
    async listContacts(workspaceId, { limit = 100, nextKey } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Contact page limit must be between 1 and 100.");
      const pk = `WORKSPACE#${workspaceId}#CONTACTS`;
      const result = await client.send(new QueryCommand({
        TableName: table,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: { ":pk": pk, ":prefix": "CONTACT#" },
        ScanIndexForward: true, Limit: limit,
        ...(nextKey ? { ExclusiveStartKey: nextKey } : {})
      }));
      return { items: result.Items || [], nextKey: result.LastEvaluatedKey || null };
    },
    async upsertContact(workspaceId, phone, contactName, details = {}) {
      if (typeof phone !== "string" || !/^\+?[1-9]\d{6,14}$/.test(phone)) throw new Error("A valid international phone number is required.");
      const normalized = phone.replace(/^\+/, "");
      const pk = `WORKSPACE#${workspaceId}#CONTACTS`;
      const key = { PK: pk, SK: `CONTACT#${normalized}` };
      const now = new Date().toISOString();
      const item = {
        ...key, entityType: "WORKSPACE_CONTACT", workspaceId,
        id: normalized, phone: `+${normalized}`, phoneId: normalized,
        name: String(contactName || `+${normalized}`),
        email: String(details.email || ""), notes: String(details.notes || ""),
        source: details.source || "local", updatedAt: now, createdAt: now
      };
      await client.send(new PutCommand({ TableName: table, Item: item }));
      return { id: item.id, phone: item.phone, name: item.name, email: item.email, notes: item.notes, source: item.source, updatedAt: now };
    },
    async deleteContact(workspaceId, contactId) {
      if (typeof contactId !== "string" || !/^[1-9]\d{6,14}$/.test(contactId)) throw new Error("A valid contact ID is required.");
      await client.send(new DeleteCommand({ TableName: table, Key: { PK: `WORKSPACE#${workspaceId}#CONTACTS`, SK: `CONTACT#${contactId}` } }));
    },
    async listQuickReplies(workspaceId, { limit = 100, nextKey } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Quick Reply page limit must be between 1 and 100.");
      const pk = `WORKSPACE#${workspaceId}#QUICK_REPLIES`;
      const result = await client.send(new QueryCommand({
        TableName: table,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: { ":pk": pk, ":prefix": "QUICK_REPLY#" },
        ScanIndexForward: true, Limit: limit,
        ...(nextKey ? { ExclusiveStartKey: nextKey } : {})
      }));
      return { items: result.Items || [], nextKey: result.LastEvaluatedKey || null };
    },
    async saveQuickReply(workspaceId, reply) {
      const id = reply.id || require("crypto").randomUUID();
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("A valid Quick Reply ID is required.");
      const now = new Date().toISOString();
      const key = { PK: `WORKSPACE#${workspaceId}#QUICK_REPLIES`, SK: `QUICK_REPLY#${id}` };
      const item = {
        ...key, entityType: "WORKSPACE_QUICK_REPLY", workspaceId, id,
        title: reply.title, shortcut: reply.shortcut, message: reply.message,
        createdAt: reply.createdAt || now, updatedAt: now
      };
      await client.send(new PutCommand({ TableName: table, Item: item }));
      return item;
    },
    async deleteQuickReply(workspaceId, id) {
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("A valid Quick Reply ID is required.");
      await client.send(new DeleteCommand({
        TableName: table,
        Key: { PK: `WORKSPACE#${workspaceId}#QUICK_REPLIES`, SK: `QUICK_REPLY#${id}` }
      }));
    },
    async updateChatState(workspaceId, chatId, updates) {
      const key = workspaceOwnerIndexKey(workspaceId, chatId);
      const names = {};
      const values = { ":workspace": workspaceId, ":now": new Date().toISOString() };
      const sets = [];
      for (const [field, value] of Object.entries(updates)) {
        const name = `#${field}`, token = `:${field}`;
        names[name] = field; values[token] = value; sets.push(`${name} = ${token}`);
      }
      sets.push("#updatedAt = :now"); names["#updatedAt"] = "updatedAt";
      await client.send(new UpdateCommand({ TableName: table, Key: key,
        UpdateExpression: `SET ${sets.join(", ")}`,
        ConditionExpression: "workspaceId = :workspace AND entityType = :entity",
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: { ...values, ":entity": "WORKSPACE_CHAT_INDEX" }
      }));
    },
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
    async updateMessageState(workspaceId, chatId, messageId, pinned) {
      const message = await this.getMessage(workspaceId, chatId, messageId);
      if (!message) return false;
      await client.send(new UpdateCommand({
        TableName: table, Key: { PK: message.PK, SK: message.SK },
        UpdateExpression: "SET pinned = :pinned, pinnedAt = :pinnedAt",
        ConditionExpression: "workspaceId = :workspace AND entityType = :entity",
        ExpressionAttributeValues: { ":pinned": pinned, ":pinnedAt": pinned ? new Date().toISOString() : null, ":workspace": workspaceId, ":entity": "WORKSPACE_MESSAGE" }
      }));
      return true;
    },
    async deleteMessages(workspaceId, chatId, messageIds) {
      const wanted = new Set(messageIds), key = workspaceChatKey(workspaceId, chatId);
      let cursor, deleted = [], mediaPaths = [];
      do {
        const result = await client.send(new QueryCommand({
          TableName: table, KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
          ExpressionAttributeValues: { ":pk": key.PK, ":prefix": "MESSAGE#" },
          ...(cursor ? { ExclusiveStartKey: cursor } : {})
        }));
        for (const item of (result.Items || []).filter(x => wanted.has(x.messageId))) {
          deleted.push(item.messageId);
          if (typeof item.mediaStoragePath === "string") mediaPaths.push(item.mediaStoragePath);
          await client.send(new DeleteCommand({ TableName: table, Key: { PK: item.PK, SK: item.SK }, ConditionExpression: "workspaceId = :workspace", ExpressionAttributeValues: { ":workspace": workspaceId } }));
        }
        cursor = result.LastEvaluatedKey;
      } while (cursor && deleted.length < wanted.size);
      return { deletedMessageIds: deleted, mediaPaths };
    },
    async deleteChat(workspaceId, chatId) {
      const key = workspaceChatKey(workspaceId, chatId);
      let cursor, mediaPaths = [], deletedItems = 0;
      do {
        const result = await client.send(new QueryCommand({ TableName: table, KeyConditionExpression: "PK = :pk", ExpressionAttributeValues: { ":pk": key.PK }, ...(cursor ? { ExclusiveStartKey: cursor } : {}) }));
        const items = result.Items || [];
        for (let i = 0; i < items.length; i += 25) {
          const batch = items.slice(i, i + 25);
          for (const item of batch) if (typeof item.mediaStoragePath === "string") mediaPaths.push(item.mediaStoragePath);
          await client.send(new BatchWriteCommand({ RequestItems: { [table]: batch.map(item => ({ DeleteRequest: { Key: { PK: item.PK, SK: item.SK } } })) } }));
          deletedItems += batch.length;
        }
        cursor = result.LastEvaluatedKey;
      } while (cursor);
      await client.send(new DeleteCommand({ TableName: table, Key: workspaceOwnerIndexKey(workspaceId, chatId), ConditionExpression: "workspaceId = :workspace AND entityType = :entity", ExpressionAttributeValues: { ":workspace": workspaceId, ":entity": "WORKSPACE_CHAT_INDEX" } }));
      return { deletedItems, mediaPaths };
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
        ":now": now
      };
      await client.send(new UpdateCommand({
        TableName: table, Key: key,
        UpdateExpression: "SET entityType = :type, workspaceId = :workspace, chatId = :chatId, customerPhone = :phone, #name = :name, lastMessage = :last, lastMessageAt = :at, lastMessageDirection = :direction, updatedAt = :now",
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
    async claimSendRequest(workspaceId, chatId, clientMessageId, payloadHash) {
      if (typeof clientMessageId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId) ||
          typeof payloadHash !== "string" || !/^[a-f0-9]{64}$/.test(payloadHash)) {
        throw new Error("A valid workspace send request ID and payload hash are required.");
      }
      const chatKey = workspaceChatKey(workspaceId, chatId);
      const key = { PK: chatKey.PK, SK: `SEND#${clientMessageId}` };
      const now = new Date().toISOString();
      try {
        await client.send(new PutCommand({
          TableName: table,
          Item: { ...key, entityType: "WORKSPACE_SEND_REQUEST", workspaceId, chatId: String(chatId).replace(/^\\+/, ""), payloadHash, status: "processing", attempts: 1, createdAt: now, updatedAt: now },
          ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)"
        }));
        return { state: "claimed", ref: { workspaceId, chatId, clientMessageId } };
      } catch (error) {
        if (error.name !== "ConditionalCheckFailedException") throw error;
      }
      const existing = await client.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true }));
      const request = existing.Item;
      if (!request) { const error = new Error("Send request state could not be read; retry."); error.retryable = true; throw error; }
      if (request.payloadHash !== payloadHash) { const error = new Error("This send ID was already used for a different message."); error.statusCode = 409; error.retryable = false; throw error; }
      if (request.status === "completed") return { state: "completed", messageId: request.messageId, ref: { workspaceId, chatId, clientMessageId } };
      if (request.status !== "failed") return { state: "pending", ref: { workspaceId, chatId, clientMessageId } };
      try {
        await client.send(new UpdateCommand({
          TableName: table, Key: key,
          UpdateExpression: "SET #status = :processing, attempts = if_not_exists(attempts, :zero) + :one, updatedAt = :now",
          ConditionExpression: "#status = :failed AND payloadHash = :hash",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: { ":processing": "processing", ":failed": "failed", ":hash": payloadHash, ":zero": 0, ":one": 1, ":now": now }
        }));
        return { state: "claimed", ref: { workspaceId, chatId, clientMessageId } };
      } catch (error) {
        if (error.name !== "ConditionalCheckFailedException") throw error;
        return { state: "pending", ref: { workspaceId, chatId, clientMessageId } };
      }
    },
    async completeSendRequest(ref, messageId) {
      if (!ref || typeof ref.workspaceId !== "string" || typeof ref.chatId !== "string" || typeof ref.clientMessageId !== "string") throw new Error("A valid workspace send reference is required.");
      const key = { ...workspaceChatKey(ref.workspaceId, ref.chatId), SK: `SEND#${ref.clientMessageId}` };
      await client.send(new UpdateCommand({
        TableName: table, Key: key,
        UpdateExpression: "SET #status = :completed, messageId = :messageId, updatedAt = :now",
        ConditionExpression: "#status = :processing",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: { ":completed": "completed", ":processing": "processing", ":messageId": messageId, ":now": new Date().toISOString() }
      }));
    },
    async markSendRequestFailed(ref, error) {
      if (!error?.definitive) return;
      if (!ref || typeof ref.workspaceId !== "string" || typeof ref.chatId !== "string" || typeof ref.clientMessageId !== "string") throw new Error("A valid workspace send reference is required.");
      const key = { ...workspaceChatKey(ref.workspaceId, ref.chatId), SK: `SEND#${ref.clientMessageId}` };
      await client.send(new UpdateCommand({
        TableName: table, Key: key,
        UpdateExpression: "SET #status = :failed, #error = :error, updatedAt = :now",
        ConditionExpression: "#status = :processing",
        ExpressionAttributeNames: { "#status": "status", "#error": "error" },
        ExpressionAttributeValues: { ":failed": "failed", ":processing": "processing", ":error": String(error.message || "Message could not be sent.").slice(0, 300), ":now": new Date().toISOString() }
      }));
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
