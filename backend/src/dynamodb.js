const {
  DynamoDBClient
} = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  QueryCommand,
  TransactWriteCommand
} = require("@aws-sdk/lib-dynamodb");

let documentClient;

function getDocumentClient() {
  if (!documentClient) {
    const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1";
    documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
      marshallOptions: { removeUndefinedValues: true }
    });
  }
  return documentClient;
}

function getTableName() {
  const tableName = process.env.DYNAMODB_TABLE || "JoyInboxMessages";
  if (!/^[A-Za-z0-9_.-]{3,255}$/.test(tableName)) {
    throw new Error("DYNAMODB_TABLE is invalid.");
  }
  return tableName;
}

function chatKey(chatId) {
  if (typeof chatId !== "string" || !/^\+?\d{6,20}$/.test(chatId)) {
    throw new Error("A valid chat ID is required.");
  }
  return { PK: `CHAT#${chatId.replace(/^\+/, "")}`, SK: "META" };
}

function messageKey(chatId, timestamp, messageId) {
  const chat = chatKey(chatId);
  if (!(timestamp instanceof Date) || Number.isNaN(timestamp.getTime())) {
    throw new Error("A valid message timestamp is required.");
  }
  if (typeof messageId !== "string" || !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) {
    throw new Error("A valid message ID is required.");
  }
  return {
    PK: chat.PK,
    SK: `MESSAGE#${timestamp.toISOString()}#${messageId}`
  };
}

async function getChat(chatId) {
  const result = await getDocumentClient().send(new GetCommand({
    TableName: getTableName(),
    Key: chatKey(chatId),
    ConsistentRead: true
  }));
  return result.Item || null;
}

async function putChat(chatId, attributes, { createOnly = false } = {}) {
  if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) {
    throw new Error("Chat attributes must be an object.");
  }
  const item = {
    ...attributes,
    ...chatKey(chatId),
    entityType: "CHAT",
    updatedAt: new Date().toISOString()
  };
  await getDocumentClient().send(new PutCommand({
    TableName: getTableName(),
    Item: item,
    ...(createOnly ? { ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)" } : {})
  }));
  return item;
}

async function updateChat(chatId, updates) {
  if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
    throw new Error("Chat updates must be an object.");
  }
  const entries = Object.entries({ ...updates, updatedAt: new Date().toISOString() })
    .filter(([name]) => name !== "PK" && name !== "SK" && name !== "entityType");
  if (!entries.length) return getChat(chatId);
  const names = {};
  const values = {};
  const assignments = entries.map(([name, value], index) => {
    names[`#n${index}`] = name;
    values[`:v${index}`] = value;
    return `#n${index} = :v${index}`;
  });
  const result = await getDocumentClient().send(new UpdateCommand({
    TableName: getTableName(),
    Key: chatKey(chatId),
    UpdateExpression: `SET ${assignments.join(", ")}`,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
    ConditionExpression: "attribute_exists(PK) AND attribute_exists(SK)",
    ReturnValues: "ALL_NEW"
  }));
  return result.Attributes || null;
}

async function putMessage(chatId, message, { createOnly = false } = {}) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    throw new Error("Message attributes must be an object.");
  }
  const timestamp = message.timestamp instanceof Date
    ? message.timestamp
    : new Date(message.timestamp);
  const messageId = message.messageId;
  const item = {
    ...message,
    ...messageKey(chatId, timestamp, messageId),
    entityType: "MESSAGE",
    chatId: chatId.replace(/^\+/, ""),
    timestamp: timestamp.toISOString()
  };
  await getDocumentClient().send(new PutCommand({
    TableName: getTableName(),
    Item: item,
    ...(createOnly ? { ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)" } : {})
  }));
  return item;
}

async function listMessages(chatId, { limit = 50, nextKey } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Message page limit must be between 1 and 100.");
  }
  const result = await getDocumentClient().send(new QueryCommand({
    TableName: getTableName(),
    KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
    ExpressionAttributeValues: {
      ":pk": chatKey(chatId).PK,
      ":prefix": "MESSAGE#"
    },
    ScanIndexForward: false,
    Limit: limit,
    ...(nextKey ? { ExclusiveStartKey: nextKey } : {})
  }));
  return {
    items: result.Items || [],
    nextKey: result.LastEvaluatedKey || null
  };
}

async function deleteItem(key) {
  await getDocumentClient().send(new DeleteCommand({
    TableName: getTableName(),
    Key: key
  }));
}

async function transactWrite(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
    throw new Error("A DynamoDB transaction must contain 1 to 100 operations.");
  }
  await getDocumentClient().send(new TransactWriteCommand({
    TransactItems: items
  }));
}


function sendRequestKey(chatId, clientMessageId) {
  const chat = chatKey(chatId);
  if (typeof clientMessageId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId)) {
    throw new Error("A valid client message ID is required.");
  }
  return { PK: chat.PK, SK: `SEND#${clientMessageId}` };
}

async function claimSendRequest(chatId, clientMessageId, payloadHash) {
  const key = sendRequestKey(chatId, clientMessageId);
  if (typeof payloadHash !== "string" || !/^[a-f0-9]{64}$/.test(payloadHash)) {
    throw new Error("A valid send payload hash is required.");
  }
  const now = new Date().toISOString();
  const item = {
    ...key,
    entityType: "SEND_REQUEST",
    payloadHash,
    status: "processing",
    attempts: 1,
    createdAt: now,
    updatedAt: now
  };
  try {
    await getDocumentClient().send(new PutCommand({
      TableName: getTableName(),
      Item: item,
      ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)"
    }));
    return { state: "claimed", ref: { chatId, clientMessageId } };
  } catch (error) {
    if (error.name !== "ConditionalCheckFailedException") throw error;
  }

  const existing = await getDocumentClient().send(new GetCommand({
    TableName: getTableName(),
    Key: key,
    ConsistentRead: true
  }));
  const request = existing.Item;
  if (!request) {
    const error = new Error("Send request state could not be read; retry the request.");
    error.retryable = true;
    throw error;
  }
  if (request.payloadHash !== payloadHash) {
    const error = new Error("This send ID was already used for a different message.");
    error.statusCode = 409;
    error.retryable = false;
    throw error;
  }
  if (request.status === "completed") {
    return { state: "completed", messageId: request.messageId, ref: { chatId, clientMessageId } };
  }
  if (request.status !== "failed") {
    return { state: "pending", ref: { chatId, clientMessageId } };
  }
  try {
    await getDocumentClient().send(new UpdateCommand({
      TableName: getTableName(),
      Key: key,
      UpdateExpression: "SET #status = :processing, attempts = if_not_exists(attempts, :zero) + :one, updatedAt = :now",
      ConditionExpression: "#status = :failed AND payloadHash = :hash",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":processing": "processing",
        ":failed": "failed",
        ":hash": payloadHash,
        ":zero": 0,
        ":one": 1,
        ":now": now
      }
    }));
    return { state: "claimed", ref: { chatId, clientMessageId } };
  } catch (error) {
    if (error.name !== "ConditionalCheckFailedException") throw error;
    return { state: "pending", ref: { chatId, clientMessageId } };
  }
}

async function completeSendRequest(ref, messageId) {
  if (!ref || typeof ref.chatId !== "string" || typeof ref.clientMessageId !== "string") {
    throw new Error("A valid send request reference is required.");
  }
  await getDocumentClient().send(new UpdateCommand({
    TableName: getTableName(),
    Key: sendRequestKey(ref.chatId, ref.clientMessageId),
    UpdateExpression: "SET #status = :completed, messageId = :messageId, updatedAt = :now",
    ConditionExpression: "#status = :processing",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: {
      ":completed": "completed",
      ":processing": "processing",
      ":messageId": messageId,
      ":now": new Date().toISOString()
    }
  }));
}

async function markSendRequestFailed(ref, error) {
  if (!error?.definitive) return;
  if (!ref || typeof ref.chatId !== "string" || typeof ref.clientMessageId !== "string") {
    throw new Error("A valid send request reference is required.");
  }
  await getDocumentClient().send(new UpdateCommand({
    TableName: getTableName(),
    Key: sendRequestKey(ref.chatId, ref.clientMessageId),
    UpdateExpression: "SET #status = :failed, #error = :error, updatedAt = :now",
    ConditionExpression: "#status = :processing",
    ExpressionAttributeNames: { "#status": "status", "#error": "error" },
    ExpressionAttributeValues: {
      ":failed": "failed",
      ":processing": "processing",
      ":error": String(error.message || "Message could not be sent.").slice(0, 300),
      ":now": new Date().toISOString()
    }
  }));
}


function ownerKey(ownerId, suffix) {
  if (typeof ownerId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)) {
    throw new Error("A valid owner ID is required.");
  }
  return { PK: `OWNER#${ownerId}`, SK: suffix };
}

async function upsertChatIndex(ownerId, chatId, chat = {}) {
  const normalized = chatKey(chatId).PK.slice(5);
  const key = ownerKey(ownerId, `CHAT#${normalized}`);
  const now = new Date().toISOString();
  const item = {
    ...key,
    entityType: "CHAT_INDEX",
    chatId: normalized,
    customerPhone: chat.customerPhone || `+${normalized}`,
    customerName: chat.customerName || chat.contactName || `+${normalized}`,
    lastMessage: String(chat.lastMessage || ""),
    lastMessageAt: chat.lastMessageAt || now,
    lastMessageDirection: chat.lastMessageDirection || "incoming",
    unreadCount: Number.isInteger(chat.unreadCount) ? chat.unreadCount : 0,
    pinned: Boolean(chat.pinned),
    archived: Boolean(chat.archived),
    updatedAt: now
  };
  await getDocumentClient().send(new PutCommand({ TableName: getTableName(), Item: item }));
  return item;
}

async function getChatIndex(ownerId, chatId) {
  const normalized = chatKey(chatId).PK.slice(5);
  const result = await getDocumentClient().send(new GetCommand({
    TableName: getTableName(),
    Key: ownerKey(ownerId, `CHAT#${normalized}`),
    ConsistentRead: true
  }));
  return result.Item || null;
}

async function deleteChatIndex(ownerId, chatId) {
  const normalized = chatKey(chatId).PK.slice(5);
  await deleteItem(ownerKey(ownerId, `CHAT#${normalized}`));
}

async function listOwnerItems(ownerId, prefix, { limit = 100, nextKey } = {}) {
  if (typeof prefix !== "string" || !/^[A-Z_#-]{2,40}$/.test(prefix)) {
    throw new Error("A valid owner item prefix is required.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Owner item page limit must be between 1 and 100.");
  }
  const result = await getDocumentClient().send(new QueryCommand({
    TableName: getTableName(),
    KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
    ExpressionAttributeValues: {
      ":pk": ownerKey(ownerId, "").PK,
      ":prefix": prefix
    },
    ScanIndexForward: false,
    Limit: limit,
    ...(nextKey ? { ExclusiveStartKey: nextKey } : {})
  }));
  return { items: result.Items || [], nextKey: result.LastEvaluatedKey || null };
}

function deletedChatKey(chatId) {
  const chat = chatKey(chatId);
  return { PK: chat.PK, SK: "DELETED" };
}

async function saveIncomingMessage(chatId, message, chatUpdates) {
  const timestamp = message.timestamp instanceof Date ? message.timestamp : new Date(message.timestamp);
  const item = {
    ...message,
    ...messageKey(chatId, timestamp, message.messageId),
    entityType: "MESSAGE",
    chatId: chatId.replace(/^\+/, ""),
    timestamp: timestamp.toISOString()
  };
  const now = new Date().toISOString();
  const chatKeyValue = chatKey(chatId);
  try {
    await getDocumentClient().send(new TransactWriteCommand({
      TransactItems: [
        {
          ConditionCheck: {
            TableName: getTableName(),
            Key: deletedChatKey(chatId),
            ConditionExpression: "attribute_not_exists(PK) OR (attribute_exists(deletedAt) AND deletedAt < :messageTime AND (attribute_not_exists(deleting) OR deleting = :false))",
            ExpressionAttributeValues: {
              ":messageTime": timestamp.toISOString(),
              ":false": false
            }
          }
        },
        {
          Put: {
            TableName: getTableName(),
            Item: item,
            ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)"
          }
        },
        {
          Update: {
            TableName: getTableName(),
            Key: chatKeyValue,
            UpdateExpression: "SET #entity = :chat, customerPhone = :phone, customerName = :name, lastMessage = :lastMessage, lastMessageAt = :messageTime, lastMessageDirection = :direction, updatedAt = :now ADD unreadCount :one",
            ExpressionAttributeNames: { "#entity": "entityType" },
            ExpressionAttributeValues: {
              ":chat": "CHAT",
              ":phone": chatId.replace(/^\+/, ""),
              ":name": String(chatUpdates.customerName || chatId),
              ":lastMessage": String(chatUpdates.lastMessage || ""),
              ":messageTime": timestamp.toISOString(),
              ":direction": "incoming",
              ":now": now,
              ":one": 1
            }
          }
        }
      ]
    }));
    return true;
  } catch (error) {
    if (error.name === "TransactionCanceledException" || error.name === "ConditionalCheckFailedException") {
      const existing = await getDocumentClient().send(new GetCommand({
        TableName: getTableName(),
        Key: messageKey(chatId, timestamp, message.messageId),
        ConsistentRead: true
      }));
      if (existing.Item) return false;
    }
    throw error;
  }
}

async function getMessage(chatId, messageId) {
  let ExclusiveStartKey;
  do {
    const result = await getDocumentClient().send(new QueryCommand({
      TableName: getTableName(),
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
      FilterExpression: "messageId = :messageId",
      ExpressionAttributeValues: {
        ":pk": chatKey(chatId).PK,
        ":prefix": "MESSAGE#",
        ":messageId": messageId
      },
      ...(ExclusiveStartKey ? { ExclusiveStartKey } : {})
    }));
    const match = (result.Items || []).find((item) => item.messageId === messageId);
    if (match) return match;
    ExclusiveStartKey = result.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return null;
}

async function updateMessageStatus(chatId, messageId, nextStatus) {
  const message = await getMessage(chatId, messageId);
  if (!message) return false;
  const rank = { failed: 0, sent: 1, delivered: 2, read: 3, received: 4 };
  if (!(nextStatus in rank) || rank[nextStatus] <= (rank[message.status] ?? -1)) return false;
  await getDocumentClient().send(new UpdateCommand({
    TableName: getTableName(),
    Key: { PK: message.PK, SK: message.SK },
    UpdateExpression: "SET #status = :status, statusUpdatedAt = :updatedAt",
    ConditionExpression: "#status = :previousStatus",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: {
      ":status": nextStatus,
      ":previousStatus": message.status,
      ":updatedAt": new Date().toISOString()
    }
  }));
  return true;
}

async function upsertContact(ownerId, phone, contactName, details = {}) {
  const normalized = chatKey(phone).PK.slice(5);
  const key = ownerKey(ownerId, `CONTACT#${normalized}`);
  const now = new Date().toISOString();
  const isManual = details.source === "local";
  const updateParts = [
    "entityType = :type", "phone = :phone", "phoneId = :phoneId",
    "#name = :name", "#source = :source", "updatedAt = :now",
    "createdAt = if_not_exists(createdAt, :now)"
  ];
  const values = {
    ":type": "CONTACT", ":phone": `+${normalized}`, ":phoneId": normalized,
    ":name": String(contactName || `+${normalized}`),
    ":source": details.source || "whatsapp", ":now": now
  };
  if (isManual) {
    updateParts.push("email = :email", "notes = :notes");
    values[":email"] = String(details.email || "");
    values[":notes"] = String(details.notes || "");
  } else {
    updateParts.push("lastSeenAt = :now", "email = if_not_exists(email, :empty)", "notes = if_not_exists(notes, :empty)");
    values[":empty"] = "";
  }
  await getDocumentClient().send(new UpdateCommand({
    TableName: getTableName(), Key: key,
    UpdateExpression: `SET ${updateParts.join(", ")}`,
    ExpressionAttributeNames: { "#name": "name", "#source": "source" },
    ExpressionAttributeValues: values
  }));
  return { id: normalized, phone: `+${normalized}`, name: String(contactName || `+${normalized}`), email: values[":email"] || "", notes: values[":notes"] || "", source: details.source || "whatsapp", updatedAt: now };
}
async function deleteContact(ownerId, contactId) {
  if (!/^[1-9]\\d{6,14}$/.test(String(contactId))) throw new Error("A valid contact ID is required.");
  await getDocumentClient().send(new DeleteCommand({
    TableName: getTableName(),
    Key: ownerKey(ownerId, `CONTACT#${contactId}`)
  }));
}

async function saveQuickReply(ownerId, reply) {
  const id = reply.id || require("crypto").randomUUID();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("A valid Quick Reply ID is required.");
  const key = ownerKey(ownerId, `QUICK_REPLY#${id}`);
  const now = new Date().toISOString();
  const item = {
    ...key, entityType: "QUICK_REPLY", id,
    title: reply.title, shortcut: reply.shortcut, message: reply.message,
    createdAt: reply.createdAt || now, updatedAt: now
  };
  await getDocumentClient().send(new PutCommand({ TableName: getTableName(), Item: item }));
  return item;
}

async function deleteQuickReply(ownerId, id) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("A valid Quick Reply ID is required.");
  await getDocumentClient().send(new DeleteCommand({
    TableName: getTableName(), Key: ownerKey(ownerId, `QUICK_REPLY#${id}`)
  }));
}

async function getGreetingSettings(ownerId) {
  const result = await getDocumentClient().send(new GetCommand({
    TableName: getTableName(),
    Key: ownerKey(ownerId, "SETTINGS#GREETING"),
    ConsistentRead: true
  }));
  return result.Item || {};
}

async function claimGreeting(chatId, inboundMessageId, inboundTime) {
  const key = chatKey(chatId);
  try {
    await getDocumentClient().send(new UpdateCommand({
      TableName: getTableName(),
      Key: key,
      UpdateExpression: "SET greetingAttemptedFor = :messageId, greetingStatus = :status, greetingAttemptedAt = :now",
      ConditionExpression: "attribute_exists(PK) AND attribute_not_exists(greetingAttemptedFor)",
      ExpressionAttributeValues: {
        ":messageId": inboundMessageId,
        ":status": inboundTime,
        ":now": new Date().toISOString()
      }
    }));
    return true;
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") return false;
    throw error;
  }
}

async function updateGreeting(chatId, inboundMessageId, updates) {
  const key = chatKey(chatId);
  const entries = Object.entries({ ...updates, updatedAt: new Date().toISOString() })
    .filter(([name]) => !["PK", "SK", "entityType"].includes(name));
  const names = { "#attempted": "greetingAttemptedFor" };
  const values = { ":messageId": inboundMessageId };
  const sets = entries.map(([name, value], index) => {
    names[`#n${index}`] = name;
    values[`:v${index}`] = value instanceof Date ? value.toISOString() : value;
    return `#n${index} = :v${index}`;
  });
  await getDocumentClient().send(new UpdateCommand({
    TableName: getTableName(),
    Key: key,
    UpdateExpression: `SET ${sets.join(", ")}`,
    ConditionExpression: "#attempted = :messageId",
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values
  }));
}


async function updateMessage(chatId, messageId, updates) {
  const message = await getMessage(chatId, messageId);
  if (!message) return null;
  const entries = Object.entries({ ...updates, updatedAt: new Date().toISOString() })
    .filter(([name]) => !["PK", "SK", "entityType", "messageId", "chatId"].includes(name));
  const names = {};
  const values = {};
  const sets = entries.map(([name, value], index) => {
    names[`#n${index}`] = name;
    values[`:v${index}`] = value instanceof Date ? value.toISOString() : value;
    return `#n${index} = :v${index}`;
  });
  await getDocumentClient().send(new UpdateCommand({
    TableName: getTableName(),
    Key: { PK: message.PK, SK: message.SK },
    UpdateExpression: `SET ${sets.join(", ")}`,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values
  }));
  return { ...message, ...updates };
}

async function deleteMessages(chatId, messageIds) {
  if (!Array.isArray(messageIds) || messageIds.length < 1 || messageIds.length > 50) {
    throw new Error("Provide 1 to 50 message IDs.");
  }
  const messages = await Promise.all(messageIds.map((id) => getMessage(chatId, id)));
  if (messages.some((message) => !message)) {
    const error = new Error("One or more selected messages were not found in this conversation.");
    error.statusCode = 404;
    throw error;
  }
  const mediaPaths = messages.map((message) => message.mediaStoragePath).filter((path) => typeof path === "string");
  for (let i = 0; i < messages.length; i += 25) {
    const chunk = messages.slice(i, i + 25);
    await transactWrite(chunk.map((message) => ({
      Delete: {
        TableName: getTableName(),
        Key: { PK: message.PK, SK: message.SK },
        ConditionExpression: "attribute_exists(PK)"
      }
    })));
  }
  return mediaPaths;
}

async function markChatDeleted(chatId, ownerId) {
  const now = new Date().toISOString();
  const key = deletedChatKey(chatId);
  await getDocumentClient().send(new PutCommand({
    TableName: getTableName(),
    Item: { ...key, entityType: "DELETED_CHAT", deletedAt: now, deletedBy: ownerId, deleting: true }
  }));
  return now;
}

async function finishChatDeletion(chatId, deletedAt, ownerId) {
  const chat = chatKey(chatId);
  let ExclusiveStartKey;
  do {
    const result = await getDocumentClient().send(new QueryCommand({
      TableName: getTableName(),
      KeyConditionExpression: "PK = :pk",
      ExpressionAttributeValues: { ":pk": chat.PK },
      ...(ExclusiveStartKey ? { ExclusiveStartKey } : {})
    }));
    const items = result.Items || [];
    for (let i = 0; i < items.length; i += 25) {
      const chunk = items.slice(i, i + 25);
      await transactWrite(chunk.map((item) => ({
        Delete: { TableName: getTableName(), Key: { PK: item.PK, SK: item.SK } }
      })));
    }
    ExclusiveStartKey = result.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  await getDocumentClient().send(new PutCommand({
    TableName: getTableName(),
    Item: {
      ...deletedChatKey(chatId),
      entityType: "DELETED_CHAT",
      deletedAt,
      deletedBy: ownerId,
      deleting: false
    }
  }));
}


async function saveGreetingSettings(ownerId, settings) {
  const key = ownerKey(ownerId, "SETTINGS#GREETING");
  const item = {
    ...key,
    entityType: "SETTING",
    enabled: Boolean(settings.enabled),
    text: String(settings.text || ""),
    trigger: "first_inbound",
    updatedAt: new Date().toISOString()
  };
  await getDocumentClient().send(new PutCommand({
    TableName: getTableName(),
    Item: item
  }));
  return item;
}

module.exports = {
  getDocumentClient,
  getTableName,
  chatKey,
  messageKey,
  getChat,
  putChat,
  updateChat,
  putMessage,
  listMessages,
  deleteItem,
  transactWrite,
  sendRequestKey,
  claimSendRequest,
  completeSendRequest,
  markSendRequestFailed,
  saveIncomingMessage,
  getMessage,
  updateMessageStatus,
  upsertContact,
  deleteContact,
  listOwnerItems,
  upsertChatIndex,
  getChatIndex,
  deleteChatIndex,
  saveQuickReply,
  deleteQuickReply,
  getGreetingSettings,
  saveGreetingSettings,
  claimGreeting,
  updateGreeting,
  deletedChatKey,
  updateMessage,
  deleteMessages,
  markChatDeleted,
  finishChatDeletion
};
