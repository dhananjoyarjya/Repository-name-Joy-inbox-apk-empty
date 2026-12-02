const { getRecord, putRecord, createRecordIfAbsent, updateRecord, queryPartition, deleteRecord } = require("./awsStorage");
const { getExpiryEpoch, getTenantRetentionDays } = require("./retentionPolicy");

function ownerPartition(ownerId) {
  if (typeof ownerId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)) throw new TypeError("A valid authenticated owner ID is required.");
  return "OWNER#" + ownerId;
}

function normalizeChatId(chatId) {
  if (typeof chatId !== "string" || !/^\+?\d{6,20}$/.test(chatId)) throw new TypeError("A valid chat ID is required.");
  return chatId.replace(/^\+/, "");
}

function chatSortKey(chatId) { return "CHAT#" + normalizeChatId(chatId); }

function messageSortKey(chatId, timestamp, messageId) {
  const normalizedChatId = normalizeChatId(chatId);
  if (typeof messageId !== "string" || !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) throw new TypeError("A valid message ID is required.");
  const time = timestamp instanceof Date ? timestamp : new Date(timestamp || Date.now());
  if (Number.isNaN(time.getTime())) throw new TypeError("A valid message timestamp is required.");
  return "MESSAGE#" + normalizedChatId + "#" + time.toISOString() + "#" + messageId;
}

function sendRequestSortKey(chatId, clientMessageId) {
  const normalizedChatId = normalizeChatId(chatId);
  if (typeof clientMessageId !== "string" || !/^[0-9a-f-]{36}$/i.test(clientMessageId)) throw new TypeError("A valid client message ID is required.");
  return "SEND#" + normalizedChatId + "#" + clientMessageId;
}

async function listChats(ownerId, options = {}) {
  return queryPartition(ownerPartition(ownerId), { sortKeyPrefix: "CHAT#", limit: options.limit || 50, ascending: false, exclusiveStartKey: options.exclusiveStartKey });
}

async function getChat(ownerId, chatId) { return getRecord(ownerPartition(ownerId), chatSortKey(chatId)); }

async function saveChat(ownerId, chatId, fields) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new TypeError("Chat fields are required.");
  const existing = await getChat(ownerId, chatId);
  const retentionDays = await getTenantRetentionDays(ownerId);
  const item = {
    ...(existing || {}),
    ...fields,
    PK: ownerPartition(ownerId),
    SK: chatSortKey(chatId),
    entityType: "CHAT",
    chatId: normalizeChatId(chatId),
    expiresAtEpoch: getExpiryEpoch(fields.lastMessageAt || existing?.lastMessageAt, retentionDays)
  };
  await putRecord(item);
  return item;
}

async function listMessages(ownerId, chatId, options = {}) {
  const normalizedChatId = normalizeChatId(chatId);
  return queryPartition(ownerPartition(ownerId), { sortKeyPrefix: "MESSAGE#" + normalizedChatId + "#", limit: options.limit || 50, ascending: options.ascending === true, exclusiveStartKey: options.exclusiveStartKey });
}

async function findMessage(ownerId, chatId, messageId) {
  const prefix = "MESSAGE#" + normalizeChatId(chatId) + "#";
  let cursor;
  do {
    const page = await queryPartition(ownerPartition(ownerId), { sortKeyPrefix: prefix, limit: 100, ascending: false, exclusiveStartKey: cursor });
    const found = page.items.find((item) => item.messageId === messageId || item.id === messageId);
    if (found) return found;
    cursor = page.lastEvaluatedKey;
  } while (cursor);
  return null;
}

async function saveMessage(ownerId, chatId, message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) throw new TypeError("A message object is required.");
  const messageId = message.messageId || message.id;
  const timestamp = message.timestamp instanceof Date ? message.timestamp : new Date(message.timestamp || Date.now());
  const retentionDays = await getTenantRetentionDays(ownerId);
  const item = { ...message, PK: ownerPartition(ownerId), SK: messageSortKey(chatId, timestamp, messageId), entityType: "MESSAGE", chatId: normalizeChatId(chatId), messageId, timestamp: timestamp.toISOString(), expiresAtEpoch: getExpiryEpoch(timestamp, retentionDays) };
  await putRecord(item);
  return item;
}

async function saveMessageIfAbsent(ownerId, chatId, message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) throw new TypeError("A message object is required.");
  const messageId = message.messageId || message.id;
  const timestamp = message.timestamp instanceof Date ? message.timestamp : new Date(message.timestamp || Date.now());
  const retentionDays = await getTenantRetentionDays(ownerId);
  const PK = ownerPartition(ownerId);
  const SK = messageSortKey(chatId, timestamp, messageId);
  const item = { ...message, PK, SK, entityType: "MESSAGE", chatId: normalizeChatId(chatId), messageId, timestamp: timestamp.toISOString(), expiresAtEpoch: getExpiryEpoch(timestamp, retentionDays) };
  const created = await createRecordIfAbsent(item);
  return { created, item };
}

async function updateMessageById(ownerId, chatId, messageId, fields) {
  const found = await findMessage(ownerId, chatId, messageId);
  if (!found) return false;
  await updateRecord(found.PK, found.SK, fields);
  return true;
}

async function getDeletedChat(ownerId, chatId) {
  return getRecord(ownerPartition(ownerId), "DELETED#" + normalizeChatId(chatId));
}

async function markChatDeleted(ownerId, chatId, fields = {}) {
  const PK = ownerPartition(ownerId);
  const SK = "DELETED#" + normalizeChatId(chatId);
  const retentionDays = await getTenantRetentionDays(ownerId);
  await putRecord({
    PK,
    SK,
    entityType: "DELETED_CHAT",
    ...fields,
    expiresAtEpoch: getExpiryEpoch(fields.deletedAt, retentionDays)
  });
}

async function claimSendRequest(ownerId, chatId, clientMessageId, payloadHash) {
  const PK = ownerPartition(ownerId);
  const SK = sendRequestSortKey(chatId, clientMessageId);
  const now = new Date().toISOString();
  const created = await createRecordIfAbsent({ PK, SK, entityType: "SEND_REQUEST", chatId: normalizeChatId(chatId), clientMessageId, payloadHash, status: "processing", attempts: 1, createdAt: now });
  if (created) return { state: "claimed" };
  const existing = await getRecord(PK, SK);
  if (!existing || existing.payloadHash !== payloadHash) { const error = new Error("This send ID was already used for a different message."); error.statusCode = 409; error.retryable = false; throw error; }
  if (existing.status === "completed") return { state: "completed", messageId: existing.messageId };
  if (existing.status !== "failed") return { state: "pending" };
  await updateRecord(PK, SK, { status: "processing", attempts: Number(existing.attempts || 0) + 1, error: null });
  return { state: "claimed" };
}

async function updateSendRequest(ownerId, chatId, clientMessageId, fields) {
  await updateRecord(ownerPartition(ownerId), sendRequestSortKey(chatId, clientMessageId), fields);
}

async function getSetting(ownerId, settingName) {
  if (typeof settingName !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(settingName)) throw new TypeError("A valid setting name is required.");
  return getRecord(ownerPartition(ownerId), "SETTING#" + settingName);
}

async function saveSetting(ownerId, settingName, fields) {
  if (typeof settingName !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(settingName) || !fields || typeof fields !== "object" || Array.isArray(fields)) throw new TypeError("A valid setting is required.");
  const item = { ...(await getSetting(ownerId, settingName) || {}), ...fields, PK: ownerPartition(ownerId), SK: "SETTING#" + settingName, entityType: "SETTING" };
  await putRecord(item);
  return item;
}

async function updateChatFields(ownerId, chatId, fields) {
  const current = await getChat(ownerId, chatId);
  if (!current) return false;
  await updateRecord(current.PK, current.SK, fields);
  return true;
}

async function deleteMessageById(ownerId, chatId, messageId) {
  const found = await findMessage(ownerId, chatId, messageId);
  if (!found) return null;
  await deleteRecord(found.PK, found.SK);
  return found;
}

function namedRecordSortKey(kind, id) {
  if (!["CONTACT", "QUICK_REPLY", "DEVICE", "NOTE", "TAG", "WORKFLOW", "TEAM_MEMBER", "WORKSPACE", "TRIAL", "SUBSCRIPTION", "USAGE", "WHATSAPP_CONNECTION", "ENTITLEMENT", "PAYMENT", "AUDIT", "RAZORPAY_EVENT", "RAZORPAY_SUB"].includes(kind) || typeof id !== "string" || !/^[A-Za-z0-9._:+-]{1,180}$/.test(id)) throw new TypeError("A valid record ID is required.");
  return kind + "#" + id;
}

async function listNamedRecords(ownerId, kind, options = {}) {
  if (!["CONTACT", "QUICK_REPLY", "DEVICE", "NOTE", "TAG", "WORKFLOW", "TEAM_MEMBER", "WORKSPACE", "TRIAL", "SUBSCRIPTION", "USAGE", "WHATSAPP_CONNECTION", "ENTITLEMENT", "PAYMENT", "AUDIT", "RAZORPAY_EVENT", "RAZORPAY_SUB"].includes(kind)) throw new TypeError("Unsupported record type.");
  return queryPartition(ownerPartition(ownerId), { sortKeyPrefix: kind + "#", limit: options.limit || 100, ascending: options.ascending === true, exclusiveStartKey: options.exclusiveStartKey });
}

async function getNamedRecord(ownerId, kind, id) {
  return getRecord(ownerPartition(ownerId), namedRecordSortKey(kind, id));
}

async function saveNamedRecord(ownerId, kind, id, fields, options = {}) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new TypeError("Record fields are required.");
  const PK = ownerPartition(ownerId);
  const SK = namedRecordSortKey(kind, id);
  const current = await getRecord(PK, SK);
  if (options.createOnly && current) { const error = new Error("This record already exists."); error.statusCode = 409; throw error; }
  const item = { ...(current || {}), ...fields, PK, SK, entityType: kind, id };
  if (kind === "NOTE") {
    const retentionDays = await getTenantRetentionDays(ownerId);
    item.expiresAtEpoch = getExpiryEpoch(fields.createdAt || current?.createdAt, retentionDays);
  }
  await putRecord(item);
  return item;
}

async function createNamedRecordIfAbsent(ownerId, kind, id, fields) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new TypeError("Record fields are required.");
  const PK = ownerPartition(ownerId);
  const SK = namedRecordSortKey(kind, id);
  return createRecordIfAbsent({ ...fields, PK, SK, entityType: kind, id });
}

async function deleteNamedRecord(ownerId, kind, id) {
  const PK = ownerPartition(ownerId);
  const SK = namedRecordSortKey(kind, id);
  const current = await getRecord(PK, SK);
  if (!current) return false;
  await deleteRecord(PK, SK);
  return true;
}

async function removeChat(ownerId, chatId) {
  const partition = ownerPartition(ownerId);
  const chat = await getChat(ownerId, chatId);
  if (chat) await deleteRecord(partition, chatSortKey(chatId));
  let cursor;
  do {
    const page = await queryPartition(partition, { sortKeyPrefix: "MESSAGE#" + normalizeChatId(chatId) + "#", limit: 100, exclusiveStartKey: cursor });
    for (const item of page.items) await deleteRecord(partition, item.SK);
    cursor = page.lastEvaluatedKey;
  } while (cursor);
}

module.exports = { ownerPartition, listChats, getChat, saveChat, listMessages, findMessage, saveMessage, saveMessageIfAbsent, updateMessageById, getDeletedChat, markChatDeleted, claimSendRequest, updateSendRequest, getSetting, saveSetting, updateChatFields, deleteMessageById, listNamedRecords, getNamedRecord, saveNamedRecord, createNamedRecordIfAbsent, deleteNamedRecord, removeChat };
