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
    chatId: chatId.replace(/^\\+/, ""),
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
  markSendRequestFailed
};
