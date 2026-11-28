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
  transactWrite
};
