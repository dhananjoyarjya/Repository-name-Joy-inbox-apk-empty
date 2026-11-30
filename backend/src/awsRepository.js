const { getRecord, putRecord, queryPartition, deleteRecord } = require("./awsStorage");

function ownerPartition(ownerId) {
  if (typeof ownerId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)) {
    throw new TypeError("A valid authenticated owner ID is required.");
  }
  return `OWNER#${ownerId}`;
}

function chatSortKey(chatId) {
  if (typeof chatId !== "string" || !/^\\+?\\d{6,20}$/.test(chatId)) {
    throw new TypeError("A valid chat ID is required.");
  }
  return `CHAT#${chatId.replace(/^\\+/, "")}`;
}

function messageSortKey(chatId, timestamp, messageId) {
  if (typeof messageId !== "string" || !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) {
    throw new TypeError("A valid message ID is required.");
  }
  const time = timestamp instanceof Date ? timestamp : new Date(timestamp || Date.now());
  if (Number.isNaN(time.getTime())) throw new TypeError("A valid message timestamp is required.");
  return `MESSAGE#${chatId.replace(/^\\+/, "")}#${time.toISOString()}#${messageId}`;
}

async function listChats(ownerId, options = {}) {
  const result = await queryPartition(ownerPartition(ownerId), {
    sortKeyPrefix: "CHAT#",
    limit: options.limit || 50,
    ascending: false,
    exclusiveStartKey: options.exclusiveStartKey
  });
  return result;
}

async function getChat(ownerId, chatId) {
  return getRecord(ownerPartition(ownerId), chatSortKey(chatId));
}

async function saveChat(ownerId, chatId, fields) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    throw new TypeError("Chat fields are required.");
  }
  const existing = await getChat(ownerId, chatId);
  const item = {
    ...(existing || {}),
    ...fields,
    PK: ownerPartition(ownerId),
    SK: chatSortKey(chatId),
    entityType: "CHAT",
    chatId: chatId.replace(/^\\+/, "")
  };
  await putRecord(item);
  return item;
}

async function listMessages(ownerId, chatId, options = {}) {
  const normalizedChatId = chatId.replace(/^\\+/, "");
  const result = await queryPartition(ownerPartition(ownerId), {
    sortKeyPrefix: `MESSAGE#${normalizedChatId}#`,
    limit: options.limit || 50,
    ascending: options.ascending === true,
    exclusiveStartKey: options.exclusiveStartKey
  });
  return result;
}

async function getMessage(ownerId, chatId, timestamp, messageId) {
  return getRecord(ownerPartition(ownerId), messageSortKey(chatId, timestamp, messageId));
}

async function saveMessage(ownerId, chatId, message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    throw new TypeError("A message object is required.");
  }
  const timestamp = message.timestamp instanceof Date
    ? message.timestamp
    : new Date(message.timestamp || Date.now());
  const item = {
    ...message,
    PK: ownerPartition(ownerId),
    SK: messageSortKey(chatId, timestamp, message.messageId || message.id),
    entityType: "MESSAGE",
    chatId: chatId.replace(/^\\+/, ""),
    messageId: message.messageId || message.id,
    timestamp: timestamp.toISOString()
  };
  await putRecord(item);
  return item;
}

async function removeChat(ownerId, chatId) {
  const partition = ownerPartition(ownerId);
  const chat = await getChat(ownerId, chatId);
  if (chat) await deleteRecord(partition, chatSortKey(chatId));
  const messages = await listMessages(ownerId, chatId, { limit: 100 });
  for (const item of messages.items) await deleteRecord(partition, item.SK);
}

module.exports = {
  listChats,
  getChat,
  saveChat,
  listMessages,
  getMessage,
  saveMessage,
  removeChat
};
