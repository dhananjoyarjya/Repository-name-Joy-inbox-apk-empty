
const crypto = require("crypto");
const { getDb } = require("./firebase");
const { authenticateOwner, authenticateCustomer } = require("./auth");
const {
  getHeader,
  jsonResponse,
  textResponse,
  emptyResponse
} = require("./security");
const {
  verifyWebhook,
  receiveWebhook
} = require("./webhook");
const {
  normalizePhoneNumber,
  sendWhatsAppText,
  sendWhatsAppMedia,
  sendWhatsAppTemplate,
  checkWhatsAppConnection
} = require("./whatsapp");
const {
  MAX_UPLOAD_BYTES,
  deleteMessageMedia,
  getSignedMediaUrl,
  saveMessageMedia,
  uploadWhatsAppMedia,
  validateMedia
} = require("./media");
const { OWNER_UID } = require("./owner");
const { getWorkspaceForUser, getSubscriptionStatus, isSubscriptionEntitled } = require("./workspaces");
const { getWhatsAppNumber, listWhatsAppNumbersForWorkspace } = require("./whatsapp-registry");
const { getWhatsAppCredentials } = require("./secrets");
const { connectCustomerWhatsApp } = require("./meta-onboarding");
const { listWhatsAppTemplates } = require("./meta-templates");
const { createWorkspaceChatStore } = require("./workspace-chat-store");
const { getDocumentClient: getWorkspaceDocumentClient } = require("./dynamodb");
const { getTableName: getWorkspaceTableName } = require("./dynamodb");
const { workspaceChatKey, workspaceOwnerIndexKey } = require("./workspace-keys");
const workspaceChatStore = createWorkspaceChatStore({
  client: getWorkspaceDocumentClient(),
  tableName: getWorkspaceTableName()
});
const { resolveReplyContext, getReplyMessageFields } = require("./replies");
const {
  claimSendRequest,
  markSendRequestFailed
} = require("./sendRequests");
const {
  completeSendRequest,
  getChat: getDynamoChat,
  putMessage: putDynamoMessage,
  updateChat: updateDynamoChat,
  getMessage: getDynamoMessage,
  listMessages: listDynamoMessages,
  updateMessage: updateDynamoMessage,
  deleteMessages: deleteDynamoMessages,
  markChatDeleted,
  finishChatDeletion,
  getGreetingSettings: getDynamoGreetingSettings,
  saveGreetingSettings: saveDynamoGreetingSettings,
  upsertContact: upsertDynamoContact,
  deleteContact: deleteDynamoContact,
  listOwnerItems: listDynamoOwnerItems,
  upsertChatIndex: upsertDynamoChatIndex,
  getChatIndex: getDynamoChatIndex,
  deleteChatIndex: deleteDynamoChatIndex,
  saveQuickReply: saveDynamoQuickReply,
  deleteQuickReply: deleteDynamoQuickReply
} = require("./dynamodb");
const {
  getDeviceDocument,
  isValidFcmToken,
  isValidInstallationId
} = require("./push");

function getMethod(event) {
  return (
    event.requestContext?.http?.method ||
    event.httpMethod ||
    "GET"
  ).toUpperCase();
}

function getPath(event) {
  return event.rawPath || event.path || "/";
}

function parseBody(event) {
  if (!event.body) {
    return {};
  }

  const body = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  return JSON.parse(body);
}

function getClientMessageId(value) {
  if (value === undefined) return crypto.randomUUID();
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    const error = new Error("A valid client message ID is required.");
    error.statusCode = 400;
    error.retryable = false;
    throw error;
  }
  return value;
}

function hashSendPayload(payload) {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function logLatency(name, startedAt, details = {}) {
  console.info(JSON.stringify({
    metric: name,
    durationMs: Math.max(0, Date.now() - startedAt),
    ...details
  }));
}

async function connectCustomerWhatsAppRoute(event) {
  const user = await authenticateCustomer(event);
  let body;
  try { body = parseBody(event); }
  catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).length !== 3 ||
      Object.keys(body).some(key => !["code", "wabaId", "phoneNumberId"].includes(key))) {
    return jsonResponse(event, 400, { error: "code, wabaId, and phoneNumberId are required." });
  }
  const workspace = await getWorkspaceForUser(user.uid);
  if (!workspace) return jsonResponse(event, 403, { error: "An active customer workspace is required." });
  const connected = await connectCustomerWhatsApp(workspace.workspaceId, body);
  return jsonResponse(event, 201, connected);
}

async function registerFcmToken(event) {
  const owner = await authenticateOwner(event);
  let body;
  try {
    body = parseBody(event);
  } catch {
    return jsonResponse(event, 400, { error: "A valid JSON request body is required." });
  }

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    !isValidFcmToken(body.token) ||
    !isValidInstallationId(body.installationId)
  ) {
    return jsonResponse(event, 400, {
      error: "A valid FCM token and installation ID are required."
    });
  }

  const deviceRef = getDeviceDocument(getDb(), owner.uid, body.installationId);
  await deviceRef.set({
    token: body.token,
    updatedAt: new Date()
  });

  return jsonResponse(event, 200, { success: true });
}

async function removeFcmToken(event) {
  const owner = await authenticateOwner(event);
  let body;
  try {
    body = parseBody(event);
  } catch {
    return jsonResponse(event, 400, { error: "A valid JSON request body is required." });
  }

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    !isValidInstallationId(body.installationId)
  ) {
    return jsonResponse(event, 400, {
      error: "A valid installation ID is required."
    });
  }

  await getDeviceDocument(getDb(), owner.uid, body.installationId).delete();
  return jsonResponse(event, 200, { success: true });
}

async function sendMessage(event) {
  await authenticateOwner(event);

  const body = parseBody(event);

  const to = normalizePhoneNumber(body.to);
  const messageText = String(body.text || "").trim();
  const chatId = normalizePhoneNumber(body.chatId || to);

  if (!to || !messageText || !chatId || to !== chatId) {
    return jsonResponse(event, 400, {
      error: "Valid to, chatId and text are required."
    });
  }

  if (messageText.length > 4096) {
    return jsonResponse(event, 400, {
      error: "Message is too long."
    });
  }
  const clientMessageId = getClientMessageId(body.clientMessageId);
  const replyLookupStartedAt = Date.now();
  const replyContext = await resolveReplyContext(chatId, body);
  if (body.replyToMessageId || body.contextMessageId) {
    logLatency("dynamodb_reply_lookup_ms", replyLookupStartedAt);
  }

  const payloadHash = hashSendPayload({
    to,
    text: messageText,
    source: body.source === "quick_reply" ? "quick_reply" : "manual",
    contextMessageId: replyContext?.contextMessageId || null
  });
  const claimStartedAt = Date.now();
  const claim = await claimSendRequest(null, chatId, clientMessageId, payloadHash);
  logLatency("dynamodb_send_claim_ms", claimStartedAt);

  if (claim.state === "completed") {
    return jsonResponse(event, 200, {
      success: true,
      messageId: claim.messageId,
      clientMessageId
    });
  }
  if (claim.state === "pending") {
    return jsonResponse(event, 202, {
      success: true,
      pending: true,
      clientMessageId
    });
  }

  let result;
  try {
    result = await sendWhatsAppText(
      to,
      messageText,
      replyContext?.contextMessageId
    );
  } catch (error) {
    await markSendRequestFailed(claim.ref, error);
    throw error;
  }

  const timestamp = new Date();
  const persistenceStartedAt = Date.now();
  await putDynamoMessage(chatId, {
    messageId: result.messageId,
    clientMessageId,
    direction: "outgoing",
    type: "text",
    text: messageText,
    timestamp,
    status: "sent",
    source: body.source === "quick_reply" ? "quick_reply" : "manual",
    ...getReplyMessageFields(replyContext),
    sender: "owner"
  }, { createOnly: true });
  const updatedChat = await updateDynamoChat(chatId, {
    customerPhone: chatId,
    lastMessage: messageText,
    lastMessageAt: timestamp.toISOString(),
    lastMessageDirection: "outgoing"
  });
  await upsertDynamoChatIndex(OWNER_UID, chatId, updatedChat || {
    customerPhone: chatId, lastMessage: messageText, lastMessageAt: timestamp.toISOString(), lastMessageDirection: "outgoing"
  });
  await completeSendRequest(claim.ref, result.messageId);
  logLatency("dynamodb_send_persistence_ms", persistenceStartedAt);

  return jsonResponse(event, 200, {
    success: true,
    messageId: result.messageId,
    clientMessageId
  });
}

async function updateChatState(event) {
  await authenticateOwner(event);

  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse(event, 400, {
      error: "A chat state object is required."
    });
  }

  const chatId = normalizePhoneNumber(body.chatId);
  const fields = ["pinned", "archived", "markRead"];

  if (
    typeof body.chatId !== "string" ||
    !/^\+?\d{6,20}$/.test(body.chatId) ||
    !chatId
  ) {
    return jsonResponse(event, 400, {
      error: "A valid chatId is required."
    });
  }

  const updates = {};

  for (const field of fields) {
    if (Object.hasOwn(body, field)) {
      if (typeof body[field] !== "boolean") {
        return jsonResponse(event, 400, {
          error: `${field} must be a boolean.`
        });
      }

      if (field === "markRead") {
        if (body.markRead) {
          updates.unreadCount = 0;
          updates.lastReadAt = new Date();
        }
      } else {
        updates[field] = body[field];
      }
    }
  }

  if (Object.keys(body).some((field) => !["chatId", ...fields].includes(field))) {
    return jsonResponse(event, 400, {
      error: "Unsupported chat state field."
    });
  }

  if (Object.keys(updates).length === 0) {
    return jsonResponse(event, 400, {
      error: "At least one chat state update is required."
    });
  }

  const existingChat = await getDynamoChat(chatId);
  if (!existingChat) {
    return jsonResponse(event, 404, { error: "Conversation was not found." });
  }
  await updateDynamoChat(chatId, updates);

  return jsonResponse(event, 200, { success: true });
}

async function updateMessageState(event) {
  await authenticateOwner(event);

  const body = parseBody(event);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 3 ||
    typeof body.chatId !== "string" ||
    !/^\d{6,20}$/.test(body.chatId) ||
    typeof body.messageId !== "string" ||
    !/^[A-Za-z0-9._:-]{1,256}$/.test(body.messageId) ||
    typeof body.pinned !== "boolean"
  ) {
    return jsonResponse(event, 400, {
      error: "Valid chatId, messageId, and pinned fields are required."
    });
  }

  const message = await getDynamoMessage(body.chatId, body.messageId);
  if (!message) return jsonResponse(event, 404, { error: "Message was not found." });
  await updateDynamoMessage(body.chatId, body.messageId, {
    pinned: body.pinned,
    pinnedAt: body.pinned ? new Date().toISOString() : null
  });
  return jsonResponse(event, 200, { success: true });
}

async function deleteMessages(event) {
  await authenticateOwner(event);

  const body = parseBody(event);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 2 ||
    typeof body.chatId !== "string" ||
    !/^\d{6,20}$/.test(body.chatId) ||
    !Array.isArray(body.messageIds) ||
    body.messageIds.length < 1 ||
    body.messageIds.length > 50 ||
    body.messageIds.some(
      (messageId) =>
        typeof messageId !== "string" ||
        !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)
    ) ||
    new Set(body.messageIds).size !== body.messageIds.length
  ) {
    return jsonResponse(event, 400, {
      error: "Provide a valid chat ID and 1 to 50 unique message IDs."
    });
  }

  const mediaPaths = await deleteDynamoMessages(body.chatId, body.messageIds);
  for (const storagePath of mediaPaths) {
    try {
      await deleteMessageMedia(storagePath);
    } catch (cleanupError) {
      console.error("Deleted message media cleanup failed:", cleanupError);
    }
  }

  return jsonResponse(event, 200, {
    success: true,
    deletedMessageIds: body.messageIds
  });
}

async function deleteChats(event) {
  await authenticateOwner(event);

  const body = parseBody(event);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    !Array.isArray(body.chatIds) ||
    body.chatIds.length < 1 ||
    body.chatIds.length > 50 ||
    body.chatIds.some((chatId) => typeof chatId !== "string" || !/^\d{6,20}$/.test(chatId)) ||
    new Set(body.chatIds).size !== body.chatIds.length
  ) {
    return jsonResponse(event, 400, {
      error: "Provide 1 to 50 unique valid chat IDs."
    });
  }

  const deletedChatIds = [];
  const errors = [];
  for (const chatId of body.chatIds) {
    try {
      const deletedAt = await markChatDeleted(chatId, OWNER_UID);
      await finishChatDeletion(chatId, deletedAt, OWNER_UID);
      await deleteDynamoChatIndex(OWNER_UID, chatId);
      deletedChatIds.push(chatId);
    } catch (error) {
      console.error(`Chat deletion failed for ${chatId}:`, error);
      errors.push({ chatId, error: "Conversation could not be deleted." });
    }
  }

  return jsonResponse(event, errors.length ? 207 : 200, {
    deletedChatIds,
    errors
  });
}

async function sendMediaMessage(event) {
  await authenticateOwner(event);
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse(event, 400, { error: "A media message object is required." });
  }

  const to = normalizePhoneNumber(body.to);
  const chatId = normalizePhoneNumber(body.chatId);
  if (
      typeof body.to !== "string" || !/^\+?[0-9]{6,20}$/.test(body.to) ||
    typeof body.chatId !== "string" ||
    !/^\+?\d{6,20}$/.test(body.to) ||
    !/^\+?\d{6,20}$/.test(body.chatId) ||
    !to ||
    to !== chatId
  ) {
    return jsonResponse(event, 400, { error: "Valid matching to and chatId values are required." });
  }

  const replyLookupStartedAt = Date.now();
  const replyContext = await resolveReplyContext(chatId, body);
  if (body.replyToMessageId || body.contextMessageId) {
    logLatency("dynamodb_reply_lookup_ms", replyLookupStartedAt, { media: true });
  }
  const clientMessageId = getClientMessageId(body.clientMessageId);

  const encoded = String(body.fileBase64 || "");
  const maxEncodedLength = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4;
  if (
    !encoded ||
    encoded.length > maxEncodedLength ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
  ) {
    return jsonResponse(event, 400, { error: "Media payload is invalid or exceeds 3 MB." });
  }

  const buffer = Buffer.from(encoded, "base64");
  if (buffer.toString("base64") !== encoded) {
    return jsonResponse(event, 400, { error: "Media payload is not valid base64." });
  }

  let mimeType;
  try {
    mimeType = validateMedia(body.mimeType, buffer.length, MAX_UPLOAD_BYTES);
  } catch (error) {
    return jsonResponse(event, 400, { error: error.message });
  }

  const type = mimeType.startsWith("image/")
    ? "image"
    : mimeType.startsWith("video/")
      ? "video"
      : mimeType.startsWith("audio/")
        ? "audio"
        : "document";
  if (body.type !== type) {
    return jsonResponse(event, 400, { error: "File type does not match the selected attachment type." });
  }

  const caption = String(body.caption || "").trim();
  const filename = String(body.filename || "attachment")
    .replace(/[\\/\r\n]/g, "_")
    .slice(0, 180);
  if (caption.length > 1024) {
    return jsonResponse(event, 400, { error: "Caption is too long (maximum 1024 characters)." });
  }
  if (type === "audio" && caption) {
    return jsonResponse(event, 400, { error: "WhatsApp audio messages do not support captions." });
  }

  const payloadHash = hashSendPayload({
    to,
    type,
    caption,
    filename,
    mimeType,
    source: body.source === "quick_reply" ? "quick_reply" : "manual",
    contextMessageId: replyContext?.contextMessageId || null,
    contentHash: crypto.createHash("sha256").update(buffer).digest("hex")
  });
  const claimStartedAt = Date.now();
  const claim = await claimSendRequest(null, chatId, clientMessageId, payloadHash);
  logLatency("dynamodb_send_claim_ms", claimStartedAt, { media: true });

  if (claim.state === "completed") {
    return jsonResponse(event, 200, {
      success: true,
      messageId: claim.messageId,
      clientMessageId
    });
  }
  if (claim.state === "pending") {
    return jsonResponse(event, 202, {
      success: true,
      pending: true,
      clientMessageId
    });
  }

  let uploaded;
  let stored;
  let result;
  let whatsappSendStarted = false;

  try {
    uploaded = await uploadWhatsAppMedia(buffer, mimeType, filename);
    const storageId = crypto.randomUUID();
    stored = await saveMessageMedia(chatId, storageId, buffer, mimeType, filename);
    whatsappSendStarted = true;
    result = await sendWhatsAppMedia(
      to,
      type,
      uploaded.mediaId,
      caption,
      filename,
      replyContext?.contextMessageId
    );
  } catch (error) {
    if (stored?.storagePath && (!whatsappSendStarted || error.definitive)) {
      await deleteMessageMedia(stored.storagePath).catch((cleanupError) => {
        console.error("Failed to remove unsent media object:", cleanupError);
      });
    }
    if (!whatsappSendStarted) {
      error.definitive = true;
      error.retryable = false;
    }
    await markSendRequestFailed(claim.ref, error);
    throw error;
  }

  const timestamp = new Date();
  const preview = caption || `${type[0].toUpperCase()}${type.slice(1)}`;
  const persistenceStartedAt = Date.now();
  await putDynamoMessage(chatId, {
    messageId: result.messageId,
    clientMessageId,
    direction: "outgoing",
    type,
    text: caption,
    timestamp,
    status: "sent",
    source: body.source === "quick_reply" ? "quick_reply" : "manual",
    sender: "owner",
    ...getReplyMessageFields(replyContext),
    mediaId: uploaded.mediaId,
    mediaStoragePath: stored.storagePath,
    mediaMimeType: stored.mimeType,
    mediaSize: stored.size,
    mediaFilename: filename
  }, { createOnly: true });
  const updatedChat = await updateDynamoChat(chatId, {
    customerPhone: chatId,
    lastMessage: preview,
    lastMessageAt: timestamp.toISOString(),
    lastMessageDirection: "outgoing"
  });
  await upsertDynamoChatIndex(OWNER_UID, chatId, updatedChat || {
    customerPhone: chatId, lastMessage: preview, lastMessageAt: timestamp.toISOString(), lastMessageDirection: "outgoing"
  });
  await completeSendRequest(claim.ref, result.messageId);
  logLatency("dynamodb_send_persistence_ms", persistenceStartedAt, { media: true });

  return jsonResponse(event, 200, {
    success: true,
    messageId: result.messageId,
    clientMessageId
  });
}

async function retrieveMessageMedia(event) {
  await authenticateOwner(event);
  const params = event.queryStringParameters || {};
  const chatId = normalizePhoneNumber(params.chatId);
  const messageId = String(params.messageId || "");
  if (
    !/^\d{6,20}$/.test(chatId) ||
    !/^[a-zA-Z0-9_-]{1,180}$/.test(messageId)
  ) {
    return jsonResponse(event, 400, { error: "Valid chatId and messageId are required." });
  }

  const message = await getDynamoMessage(chatId, messageId);
  if (!message || !message.mediaStoragePath) {
    return jsonResponse(event, 404, { error: "Media is not available for this message." });
  }

  const media = await getSignedMediaUrl(message.mediaStoragePath);
  if (!media) {
    return jsonResponse(event, 404, { error: "Stored media could not be found." });
  }
  return jsonResponse(event, 200, media);
}


function decodeMessageCursor(value, chatId) {
  if (!value) return undefined;
  if (typeof value !== "string" || value.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    const error = new Error("Invalid message cursor.");
    error.statusCode = 400;
    throw error;
  }
  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    const key = JSON.parse(decoded);
    const expectedPk = `CHAT#${chatId}`;
    if (
      Buffer.from(decoded, "utf8").toString("base64url") !== value ||
      !key ||
      typeof key !== "object" ||
      key.PK !== expectedPk ||
      typeof key.SK !== "string" ||
      !key.SK.startsWith("MESSAGE#")
    ) {
      throw new Error("Invalid cursor key.");
    }
    return { PK: key.PK, SK: key.SK };
  } catch {
    const error = new Error("Invalid message cursor.");
    error.statusCode = 400;
    throw error;
  }
}

async function getChats(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid;
  const params = event.queryStringParameters || {};
  const limit = params.limit === undefined ? 50 : Number(params.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return jsonResponse(event, 400, { error: "limit must be an integer from 1 to 100." });
  }
  const nextKey = decodeOwnerCursor(params.cursor, ownerId, "CHAT#");
  const page = await listDynamoOwnerItems(ownerId, "CHAT#", { limit, nextKey });
  return jsonResponse(event, 200, {
    chats: page.items.map(({ PK, SK, entityType, ...chat }) => chat)
      .sort((a, b) => String(b.lastMessageAt || "").localeCompare(String(a.lastMessageAt || ""))),
    nextCursor: page.nextKey ? Buffer.from(JSON.stringify(page.nextKey), "utf8").toString("base64url") : null
  });
}

async function getMessages(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid;
  const params = event.queryStringParameters || {};
  const chatId = normalizePhoneNumber(params.chatId);
  if (typeof params.chatId !== "string" || !/^\+?\d{6,20}$/.test(params.chatId) || !chatId) {
    return jsonResponse(event, 400, { error: "A valid chatId is required." });
  }
  const requestedLimit = params.limit === undefined ? 50 : Number(params.limit);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
    return jsonResponse(event, 400, { error: "limit must be an integer from 1 to 100." });
  }
  const chatIndex = await getDynamoChatIndex(ownerId, chatId);
  if (!chatIndex) return jsonResponse(event, 404, { error: "Conversation was not found." });
  const chat = await getDynamoChat(chatId);
  if (!chat) return jsonResponse(event, 404, { error: "Conversation was not found." });
  const nextKey = decodeMessageCursor(params.cursor, chatId);
  const page = await listDynamoMessages(chatId, { limit: requestedLimit, nextKey });
  const nextCursor = page.nextKey
    ? Buffer.from(JSON.stringify(page.nextKey), "utf8").toString("base64url")
    : null;
  return jsonResponse(event, 200, {
    chatId,
    messages: page.items,
    nextCursor
  });
}

function decodeOwnerCursor(value, ownerId, prefix) {
  if (!value) return undefined;
  if (typeof value !== "string" || value.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    const error = new Error("Invalid pagination cursor.");
    error.statusCode = 400;
    throw error;
  }
  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    const key = JSON.parse(decoded);
    if (
      Buffer.from(decoded, "utf8").toString("base64url") !== value ||
      !key || key.PK !== `OWNER#${ownerId}` ||
      typeof key.SK !== "string" || !key.SK.startsWith(prefix)
    ) throw new Error("Invalid cursor key.");
    return { PK: key.PK, SK: key.SK };
  } catch {
    const error = new Error("Invalid pagination cursor.");
    error.statusCode = 400;
    throw error;
  }
}

async function getContacts(event) {
  const owner = await authenticateOwner(event);
  const params = event.queryStringParameters || {};
  const limit = params.limit === undefined ? 100 : Number(params.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return jsonResponse(event, 400, { error: "limit must be an integer from 1 to 100." });
  }
  const nextKey = decodeOwnerCursor(params.cursor, owner.uid, "CONTACT#");
  const page = await listDynamoOwnerItems(owner.uid, "CONTACT#", { limit, nextKey });
  return jsonResponse(event, 200, {
    contacts: page.items.map(({ PK, SK, entityType, ...contact }) => contact),
    nextCursor: page.nextKey ? Buffer.from(JSON.stringify(page.nextKey), "utf8").toString("base64url") : null
  });
}

async function saveContact(event) {
  const owner = await authenticateOwner(event);
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof body.phone !== "string" || !/^\+?\d{6,20}$/.test(body.phone) ||
      typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 100 ||
      (body.email !== undefined && (typeof body.email !== "string" || body.email.length > 254 || (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)))) ||
      (body.notes !== undefined && (typeof body.notes !== "string" || body.notes.length > 1000)) ||
      (body.source !== undefined && !["local", "whatsapp"].includes(body.source))) {
    return jsonResponse(event, 400, { error: "Valid contact name, phone, email, notes and source are required." });
  }
  const contact = await upsertDynamoContact(owner.uid, body.phone, body.name.trim(), {
    email: body.email || "", notes: body.notes || "", source: body.source || "local"
  });
  return jsonResponse(event, 200, { success: true, contact });
}
async function removeContact(event) {
  const owner = await authenticateOwner(event);
  const body = parseBody(event);
  if (!body || typeof body.id !== "string" || !/^[1-9]\d{6,14}$/.test(body.id)) {
    return jsonResponse(event, 400, { error: "A valid contact ID is required." });
  }
  await deleteDynamoContact(owner.uid, body.id);
  return jsonResponse(event, 200, { success: true });
}

function validateQuickReplyBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const shortcut = typeof body.shortcut === "string" ? body.shortcut.trim().replace(/^\/+/, "").toLowerCase() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!title || !message || title.length > 60 || shortcut.length > 30 || message.length > 4096) return null;
  return { title, shortcut, message };
}

async function getCustomerQuickReplies(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  const params = event.queryStringParameters || {};
  const limit = params.limit === undefined ? 100 : Number(params.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return jsonResponse(event, 400, { error: "limit must be an integer from 1 to 100." });
  const pk = `WORKSPACE#${workspace.workspaceId}#QUICK_REPLIES`;
  const nextKey = decodeWorkspaceCursor(params.cursor, pk, "QUICK_REPLY#");
  const page = await workspaceChatStore.listQuickReplies(workspace.workspaceId, { limit, nextKey });
  return jsonResponse(event, 200, {
    quickReplies: page.items.map(({ PK, SK, entityType, workspaceId, ...reply }) => reply),
    nextCursor: page.nextKey ? Buffer.from(JSON.stringify(page.nextKey), "utf8").toString("base64url") : null
  });
}

async function saveCustomerQuickReply(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  let body;
  try { body = parseBody(event); } catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  const valid = validateQuickReplyBody(body);
  if (!valid || Object.keys(body).some(key => !["id", "title", "shortcut", "message"].includes(key)) ||
      (body.id !== undefined && (typeof body.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(body.id)))) {
    return jsonResponse(event, 400, { error: "Valid title, shortcut, message and optional ID are required." });
  }
  const item = await workspaceChatStore.saveQuickReply(workspace.workspaceId, { ...valid, id: body.id });
  return jsonResponse(event, 200, { success: true, quickReply: { id: item.id, title: item.title, shortcut: item.shortcut, message: item.message, createdAt: item.createdAt, updatedAt: item.updatedAt } });
}

async function removeCustomerQuickReply(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  let body;
  try { body = parseBody(event); } catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 ||
      typeof body.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(body.id)) {
    return jsonResponse(event, 400, { error: "A valid Quick Reply ID is required." });
  }
  await workspaceChatStore.deleteQuickReply(workspace.workspaceId, body.id);
  return jsonResponse(event, 200, { success: true });
}

function decodeWorkspaceCursor(value, expectedPk, prefix) {
  if (!value) return undefined;
  if (typeof value !== "string" || value.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    const error = new Error("Invalid pagination cursor.");
    error.statusCode = 400;
    throw error;
  }
  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    const key = JSON.parse(decoded);
    if (Buffer.from(decoded, "utf8").toString("base64url") !== value ||
        !key || key.PK !== expectedPk || typeof key.SK !== "string" ||
        !key.SK.startsWith(prefix)) throw new Error("Invalid cursor key.");
    return { PK: key.PK, SK: key.SK };
  } catch {
    const error = new Error("Invalid pagination cursor.");
    error.statusCode = 400;
    throw error;
  }
}

async function getCustomerContacts(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  const params = event.queryStringParameters || {};
  const limit = params.limit === undefined ? 100 : Number(params.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return jsonResponse(event, 400, { error: "limit must be an integer from 1 to 100." });
  const pk = `WORKSPACE#${workspace.workspaceId}#CONTACTS`;
  const nextKey = decodeWorkspaceCursor(params.cursor, pk, "CONTACT#");
  const page = await workspaceChatStore.listContacts(workspace.workspaceId, { limit, nextKey });
  return jsonResponse(event, 200, {
    contacts: page.items.map(({ PK, SK, entityType, workspaceId, ...contact }) => contact),
    nextCursor: page.nextKey ? Buffer.from(JSON.stringify(page.nextKey), "utf8").toString("base64url") : null
  });
}

async function saveCustomerContact(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  let body;
  try { body = parseBody(event); } catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !["phone", "name", "email", "notes", "source"].includes(key)) ||
      typeof body.phone !== "string" || !/^\+?[1-9]\d{6,14}$/.test(body.phone) ||
      typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 100 ||
      (body.email !== undefined && (typeof body.email !== "string" || body.email.length > 254 || (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)))) ||
      (body.notes !== undefined && (typeof body.notes !== "string" || body.notes.length > 1000)) ||
      (body.source !== undefined && !["local", "whatsapp"].includes(body.source))) {
    return jsonResponse(event, 400, { error: "Valid contact name, phone, email, notes and source are required." });
  }
  const contact = await workspaceChatStore.upsertContact(workspace.workspaceId, body.phone, body.name.trim(), {
    email: body.email || "", notes: body.notes || "", source: body.source || "local"
  });
  return jsonResponse(event, 200, { success: true, contact });
}

async function removeCustomerContact(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  let body;
  try { body = parseBody(event); } catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 ||
      typeof body.id !== "string" || !/^[1-9]\d{6,14}$/.test(body.id)) {
    return jsonResponse(event, 400, { error: "A valid contact ID is required." });
  }
  await workspaceChatStore.deleteContact(workspace.workspaceId, body.id);
  return jsonResponse(event, 200, { success: true });
}

async function updateCustomerMessageState(event) {
  const customer = await authenticateCustomer(event), workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  let body; try { body = parseBody(event); } catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 3 ||
      typeof body.chatId !== "string" || !/^\+?\d{6,20}$/.test(body.chatId) ||
      typeof body.messageId !== "string" || !/^[A-Za-z0-9._:-]{1,256}$/.test(body.messageId) || typeof body.pinned !== "boolean")
    return jsonResponse(event, 400, { error: "Valid chatId, messageId and pinned fields are required." });
  const found = await workspaceChatStore.updateMessageState(workspace.workspaceId, normalizePhoneNumber(body.chatId), body.messageId, body.pinned);
  return found ? jsonResponse(event, 200, { success: true }) : jsonResponse(event, 404, { error: "Message was not found." });
}
async function deleteCustomerMessages(event) {
  const customer = await authenticateCustomer(event), workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  let body; try { body = parseBody(event); } catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 2 ||
      typeof body.chatId !== "string" || !/^\+?\d{6,20}$/.test(body.chatId) || !Array.isArray(body.messageIds) ||
      body.messageIds.length < 1 || body.messageIds.length > 50 || body.messageIds.some(id => typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,256}$/.test(id)) ||
      new Set(body.messageIds).size !== body.messageIds.length)
    return jsonResponse(event, 400, { error: "Provide a valid chat ID and 1 to 50 unique message IDs." });
  const result = await workspaceChatStore.deleteMessages(workspace.workspaceId, normalizePhoneNumber(body.chatId), body.messageIds);
  for (const path of result.mediaPaths) { try { await deleteMessageMedia(path); } catch (error) { console.error("Customer message media cleanup failed:", error); } }
  return jsonResponse(event, 200, { success: true, deletedMessageIds: result.deletedMessageIds });
}
async function deleteCustomerChats(event) {
  const customer = await authenticateCustomer(event), workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  let body; try { body = parseBody(event); } catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 ||
      !Array.isArray(body.chatIds) || body.chatIds.length < 1 || body.chatIds.length > 50 ||
      body.chatIds.some(id => typeof id !== "string" || !/^\+?\d{6,20}$/.test(id)) || new Set(body.chatIds).size !== body.chatIds.length)
    return jsonResponse(event, 400, { error: "Provide 1 to 50 unique valid conversation IDs." });
  const deletedChatIds = [], errors = [];
  for (const rawId of body.chatIds) {
    const chatId = normalizePhoneNumber(rawId);
    try {
      const result = await workspaceChatStore.deleteChat(workspace.workspaceId, chatId);
      deletedChatIds.push(chatId);
      for (const path of result.mediaPaths) { try { await deleteMessageMedia(path); } catch (error) { console.error("Customer chat media cleanup failed:", error); } }
    } catch (error) { console.error("Customer chat deletion failed:", error); errors.push({ chatId, error: "Conversation could not be deleted." }); }
  }
  return jsonResponse(event, errors.length ? 207 : 200, { deletedChatIds, errors });
}

async function updateCustomerChatState(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  let body;
  try { body = parseBody(event); } catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  const fields = ["pinned", "archived", "markRead"];
  const chatId = normalizePhoneNumber(body?.chatId);
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof body.chatId !== "string" || !/^\+?\d{6,20}$/.test(body.chatId) || !chatId ||
      Object.keys(body).some(key => !["chatId", ...fields].includes(key))) {
    return jsonResponse(event, 400, { error: "Valid chatId and supported chat state fields are required." });
  }
  const updates = {};
  for (const field of fields) {
    if (Object.hasOwn(body, field)) {
      if (typeof body[field] !== "boolean") return jsonResponse(event, 400, { error: `${field} must be a boolean.` });
      if (field === "markRead") {
        if (body.markRead) { updates.unreadCount = 0; updates.lastReadAt = new Date().toISOString(); }
      } else updates[field] = body[field];
    }
  }
  if (!Object.keys(updates).length) return jsonResponse(event, 400, { error: "At least one chat state update is required." });
  try { await workspaceChatStore.updateChatState(workspace.workspaceId, chatId, updates); }
  catch (error) {
    if (error.name === "ConditionalCheckFailedException") return jsonResponse(event, 404, { error: "Conversation was not found." });
    throw error;
  }
  return jsonResponse(event, 200, { success: true });
}

async function getCustomerChats(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  const params = event.queryStringParameters || {};
  const limit = params.limit === undefined ? 50 : Number(params.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return jsonResponse(event, 400, { error: "limit must be an integer from 1 to 100." });
  }
  const indexPk = workspaceOwnerIndexKey(workspace.workspaceId, "000000000000").PK;
  const nextKey = decodeWorkspaceCursor(params.cursor, indexPk, "CHAT#");
  const page = await workspaceChatStore.listChats(workspace.workspaceId, { limit, nextKey });
  return jsonResponse(event, 200, {
    chats: page.items.map(({ PK, SK, entityType, ...chat }) => chat),
    nextCursor: page.nextKey ? Buffer.from(JSON.stringify(page.nextKey), "utf8").toString("base64url") : null
  });
}

async function getCustomerMessages(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  const params = event.queryStringParameters || {};
  const chatId = normalizePhoneNumber(params.chatId);
  if (typeof params.chatId !== "string" || !/^\+?\d{6,20}$/.test(params.chatId) || !chatId) {
    return jsonResponse(event, 400, { error: "A valid chatId is required." });
  }
  const limit = params.limit === undefined ? 50 : Number(params.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return jsonResponse(event, 400, { error: "limit must be an integer from 1 to 100." });
  }
  const chat = await workspaceChatStore.getChat(workspace.workspaceId, chatId);
  if (!chat || chat.workspaceId !== workspace.workspaceId) {
    return jsonResponse(event, 404, { error: "Conversation was not found." });
  }
  const key = workspaceChatKey(workspace.workspaceId, chatId);
  const nextKey = decodeWorkspaceCursor(params.cursor, key.PK, "MESSAGE#");
  const page = await workspaceChatStore.listMessages(workspace.workspaceId, chatId, { limit, nextKey });
  return jsonResponse(event, 200, {
    chatId,
    messages: page.items,
    nextCursor: page.nextKey ? Buffer.from(JSON.stringify(page.nextKey), "utf8").toString("base64url") : null
  });
}

async function sendCustomerMessage(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });

  let body;
  try { body = parseBody(event); }
  catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !["phoneNumberId", "to", "chatId", "text", "clientMessageId"].includes(key)) ||
      typeof body.phoneNumberId !== "string" || !/^[0-9]{5,32}$/.test(body.phoneNumberId) ||
      typeof body.to !== "string" || !/^\+?[0-9]{6,20}$/.test(body.to) ||
      (body.chatId !== undefined && body.chatId !== body.to) ||
      typeof body.text !== "string" || !body.text.trim() || body.text.trim().length > 4096 ||
      typeof body.clientMessageId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.clientMessageId)) {
    return jsonResponse(event, 400, { error: "Valid phoneNumberId, recipient, text and clientMessageId are required." });
  }

  if (!isSubscriptionEntitled(workspace.subscription)) {
    return jsonResponse(event, 402, {
      error: "Your free trial has ended. Choose a plan to continue sending WhatsApp messages.",
      code: "SUBSCRIPTION_REQUIRED",
      subscriptionStatus: getSubscriptionStatus(workspace.subscription)
    });
  }

  const number = await getWhatsAppNumber(body.phoneNumberId);
  if (!number || number.workspaceId !== workspace.workspaceId) {
    return jsonResponse(event, 404, { error: "WhatsApp number is not connected to this workspace." });
  }
  const to = normalizePhoneNumber(body.to);
  const messageText = body.text.trim();
  const payloadHash = hashSendPayload({ workspaceId: workspace.workspaceId, phoneNumberId: body.phoneNumberId, to, text: messageText });
  const claim = await workspaceChatStore.claimSendRequest(workspace.workspaceId, to, body.clientMessageId, payloadHash);
  if (claim.state === "completed") return jsonResponse(event, 200, { success: true, messageId: claim.messageId, clientMessageId: body.clientMessageId });
  if (claim.state === "pending") return jsonResponse(event, 202, { success: true, pending: true, clientMessageId: body.clientMessageId });

  let credentials;
  let result;
  try {
    credentials = await getWhatsAppCredentials(number);
    result = await sendWhatsAppText(to, messageText, undefined, credentials);
  } catch (error) {
    if (error.definitive) await workspaceChatStore.markSendRequestFailed(claim.ref, error);
    throw error;
  }
  const timestamp = new Date();
  await workspaceChatStore.putMessage(workspace.workspaceId, to, {
    messageId: result.messageId,
    clientMessageId: body.clientMessageId,
    direction: "outgoing",
    type: "text",
    text: messageText,
    timestamp,
    status: "sent",
    sender: "business",
    source: "customer_dashboard"
  }, { createOnly: true });
  await workspaceChatStore.putChat(workspace.workspaceId, to, {
    customerPhone: to,
    lastMessage: messageText,
    lastMessageAt: timestamp.toISOString(),
    lastMessageDirection: "outgoing"
  });
  await workspaceChatStore.upsertChatIndex(workspace.workspaceId, to, {
    customerPhone: to,
    lastMessage: messageText,
    lastMessageAt: timestamp.toISOString(),
    lastMessageDirection: "outgoing"
  });
  await workspaceChatStore.completeSendRequest(claim.ref, result.messageId);
  return jsonResponse(event, 200, { success: true, messageId: result.messageId, clientMessageId: body.clientMessageId });
}



async function sendCustomerTemplateMessage(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  let body;
  try { body = parseBody(event); } catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  const allowed = ["phoneNumberId", "to", "chatId", "templateName", "language", "components", "clientMessageId"];
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !allowed.includes(key)) ||
      typeof body.phoneNumberId !== "string" || !/^\d{5,32}$/.test(body.phoneNumberId) ||
      typeof body.to !== "string" || !/^\+?\d{6,20}$/.test(body.to) ||
      (body.chatId !== undefined && body.chatId !== body.to) ||
      typeof body.templateName !== "string" || !/^[a-z0-9_]{1,512}$/.test(body.templateName) ||
      typeof body.language !== "string" || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(body.language) ||
      (body.components !== undefined && (!Array.isArray(body.components) || body.components.length > 10)) ||
      typeof body.clientMessageId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.clientMessageId)) {
    return jsonResponse(event, 400, { error: "Valid WhatsApp number, recipient, approved template, language and clientMessageId are required." });
  }
  if (!isSubscriptionEntitled(workspace.subscription)) {
    return jsonResponse(event, 402, {
      error: "Your free trial has ended. Choose a plan to continue sending WhatsApp messages.",
      code: "SUBSCRIPTION_REQUIRED",
      subscriptionStatus: getSubscriptionStatus(workspace.subscription)
    });
  }
  const number = await getWhatsAppNumber(body.phoneNumberId);
  if (!number || number.workspaceId !== workspace.workspaceId || number.status !== "active") {
    return jsonResponse(event, 404, { error: "WhatsApp number is not connected and active in this workspace." });
  }
  const to = normalizePhoneNumber(body.to);
  const credentials = await getWhatsAppCredentials(number);
  const templates = await listWhatsAppTemplates({ businessAccountId: number.businessAccountId, accessToken: credentials.accessToken });
  const approved = templates.find(item => item.name === body.templateName && item.language === body.language && item.status === "APPROVED");
  if (!approved) return jsonResponse(event, 409, { error: "This template is not approved for the selected language." });
  const components = body.components || [];
  if (components.some(component => !component || typeof component !== "object" || Array.isArray(component) ||
      !["header", "body", "button"].includes(component.type) ||
      !Array.isArray(component.parameters) || component.parameters.length > 20 ||
      component.parameters.some(parameter => !parameter || typeof parameter !== "object" || Array.isArray(parameter) ||
        !["text", "currency", "date_time", "image", "video", "document"].includes(parameter.type)))) {
    return jsonResponse(event, 400, { error: "Template components contain unsupported parameter data." });
  }
  const payloadHash = hashSendPayload({ workspaceId: workspace.workspaceId, phoneNumberId: body.phoneNumberId, to, templateName: body.templateName, language: body.language, components });
  const claim = await workspaceChatStore.claimSendRequest(workspace.workspaceId, to, body.clientMessageId, payloadHash);
  if (claim.state === "completed") return jsonResponse(event, 200, { success: true, messageId: claim.messageId, clientMessageId: body.clientMessageId });
  if (claim.state === "pending") return jsonResponse(event, 202, { success: true, pending: true, clientMessageId: body.clientMessageId });
  let result;
  try {
    result = await sendWhatsAppTemplate(to, { name: body.templateName, language: body.language, components }, credentials);
  } catch (error) {
    if (error.definitive) await workspaceChatStore.markSendRequestFailed(claim.ref, error);
    throw error;
  }
  const timestamp = new Date();
  const summary = "Template: " + body.templateName;
  await workspaceChatStore.putMessage(workspace.workspaceId, to, {
    messageId: result.messageId, clientMessageId: body.clientMessageId, direction: "outgoing",
    type: "template", text: summary, templateName: body.templateName, templateLanguage: body.language,
    templateComponents: components, timestamp, status: "sent", sender: "business", source: "customer_dashboard"
  }, { createOnly: true });
  const chat = { customerPhone: to, lastMessage: summary, lastMessageAt: timestamp.toISOString(), lastMessageDirection: "outgoing" };
  await workspaceChatStore.putChat(workspace.workspaceId, to, chat);
  await workspaceChatStore.upsertChatIndex(workspace.workspaceId, to, chat);
  await workspaceChatStore.completeSendRequest(claim.ref, result.messageId);
  return jsonResponse(event, 200, { success: true, messageId: result.messageId, clientMessageId: body.clientMessageId });
}

async function sendCustomerMediaMessage(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  let body;
  try { body = parseBody(event); } catch { return jsonResponse(event, 400, { error: "A valid JSON request body is required." }); }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !["phoneNumberId", "to", "chatId", "fileBase64", "mimeType", "filename", "type", "caption", "clientMessageId"].includes(key)) ||
      typeof body.phoneNumberId !== "string" || !/^[0-9]{5,32}$/.test(body.phoneNumberId) ||
      typeof body.to !== "string" || !/^\+?[0-9]{6,20}$/.test(body.to) ||
      (body.chatId !== undefined && body.chatId !== body.to) ||
      typeof body.fileBase64 !== "string" ||
      typeof body.mimeType !== "string" ||
      typeof body.clientMessageId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.clientMessageId)) {
    return jsonResponse(event, 400, { error: "Valid WhatsApp number, recipient, media and client message ID are required." });
  }
  if (!isSubscriptionEntitled(workspace.subscription)) {
    return jsonResponse(event, 402, { error: "Your free trial has ended. Choose a plan to continue sending WhatsApp messages.", code: "SUBSCRIPTION_REQUIRED", subscriptionStatus: getSubscriptionStatus(workspace.subscription) });
  }
  const number = await getWhatsAppNumber(body.phoneNumberId);
  if (!number || number.workspaceId !== workspace.workspaceId) {
    return jsonResponse(event, 404, { error: "WhatsApp number is not connected to this workspace." });
  }
  const to = normalizePhoneNumber(body.to);
  if (to !== normalizePhoneNumber(body.chatId || body.to)) return jsonResponse(event, 400, { error: "Recipient and chat ID must match." });
  const maxEncodedLength = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4;
  if (!body.fileBase64 || body.fileBase64.length > maxEncodedLength || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.fileBase64)) {
    return jsonResponse(event, 400, { error: "Media payload is invalid or exceeds 3 MB." });
  }
  const buffer = Buffer.from(body.fileBase64, "base64");
  if (buffer.toString("base64") !== body.fileBase64) return jsonResponse(event, 400, { error: "Media payload is not valid base64." });
  let mimeType;
  try { mimeType = validateMedia(body.mimeType, buffer.length, MAX_UPLOAD_BYTES); }
  catch (error) { return jsonResponse(event, 400, { error: error.message }); }
  const type = mimeType.startsWith("image/") ? "image" : mimeType.startsWith("video/") ? "video" : mimeType.startsWith("audio/") ? "audio" : "document";
  if (body.type !== type) return jsonResponse(event, 400, { error: "File type does not match the selected attachment type." });
  const caption = String(body.caption || "").trim();
  const filename = String(body.filename || "attachment").replace(/[\\/\\r\\n]/g, "_").slice(0, 180);
  if (caption.length > 1024 || (type === "audio" && caption)) return jsonResponse(event, 400, { error: "Caption is invalid for this media type." });
  const payloadHash = hashSendPayload({ workspaceId: workspace.workspaceId, phoneNumberId: body.phoneNumberId, to, type, caption, filename, mimeType, contentHash: crypto.createHash("sha256").update(buffer).digest("hex") });
  const claim = await workspaceChatStore.claimSendRequest(workspace.workspaceId, to, body.clientMessageId, payloadHash);
  if (claim.state === "completed") return jsonResponse(event, 200, { success: true, messageId: claim.messageId, clientMessageId: body.clientMessageId });
  if (claim.state === "pending") return jsonResponse(event, 202, { success: true, pending: true, clientMessageId: body.clientMessageId });
  let stored;
  let sendStarted = false;
  try {
    const credentials = await getWhatsAppCredentials(number);
    const uploaded = await uploadWhatsAppMedia(buffer, mimeType, filename, credentials);
    stored = await saveMessageMedia(to, crypto.randomUUID(), buffer, mimeType, filename, workspace.workspaceId);
    sendStarted = true;
    const result = await sendWhatsAppMedia(to, type, uploaded.mediaId, caption, filename, undefined, credentials);
    const timestamp = new Date();
    const preview = caption || type[0].toUpperCase() + type.slice(1);
    await workspaceChatStore.putMessage(workspace.workspaceId, to, {
      messageId: result.messageId, clientMessageId: body.clientMessageId, direction: "outgoing", type, text: caption,
      timestamp, status: "sent", sender: "business", source: "customer_dashboard",
      mediaId: uploaded.mediaId, mediaStoragePath: stored.storagePath, mediaMimeType: stored.mimeType,
      mediaSize: stored.size, mediaFilename: filename
    }, { createOnly: true });
    await workspaceChatStore.putChat(workspace.workspaceId, to, { customerPhone: to, lastMessage: preview, lastMessageAt: timestamp.toISOString(), lastMessageDirection: "outgoing" });
    await workspaceChatStore.upsertChatIndex(workspace.workspaceId, to, { customerPhone: to, lastMessage: preview, lastMessageAt: timestamp.toISOString(), lastMessageDirection: "outgoing" });
    await workspaceChatStore.completeSendRequest(claim.ref, result.messageId);
    return jsonResponse(event, 200, { success: true, messageId: result.messageId, clientMessageId: body.clientMessageId });
  } catch (error) {
    if (stored?.storagePath && (!sendStarted || error.definitive)) await deleteMessageMedia(stored.storagePath).catch(() => {});
    await workspaceChatStore.markSendRequestFailed(claim.ref, error).catch(() => {});
    throw error;
  }
}


async function retrieveCustomerMessageMedia(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  const params = event.queryStringParameters || {};
  const chatId = normalizePhoneNumber(params.chatId);
  const messageId = String(params.messageId || "");
  if (!/^\\d{6,20}$/.test(chatId) || !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) {
    return jsonResponse(event, 400, { error: "Valid chatId and messageId are required." });
  }
  const message = await workspaceChatStore.getMessage(workspace.workspaceId, chatId, messageId);
  const expectedPrefix = `workspaces/${workspace.workspaceId}/messages/${chatId}/`;
  if (!message || typeof message.mediaStoragePath !== "string" || !message.mediaStoragePath.startsWith(expectedPrefix)) {
    return jsonResponse(event, 404, { error: "Media is not available for this workspace message." });
  }
  const media = await getSignedMediaUrl(message.mediaStoragePath);
  if (!media) return jsonResponse(event, 404, { error: "Stored media could not be found." });
  return jsonResponse(event, 200, media);
}

async function getCustomerTemplates(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  const phoneNumberId = event.queryStringParameters?.phoneNumberId;
  if (typeof phoneNumberId !== "string" || !/^\d{5,32}$/.test(phoneNumberId)) {
    return jsonResponse(event, 400, { error: "A valid phoneNumberId query parameter is required." });
  }
  const number = await getWhatsAppNumber(phoneNumberId);
  if (!number || number.workspaceId !== workspace.workspaceId) {
    return jsonResponse(event, 404, { error: "WhatsApp number was not found in this workspace." });
  }
  if (!number.businessAccountId) {
    return jsonResponse(event, 409, { error: "WhatsApp Business Account ID is not available for this number." });
  }
  const credentials = await getWhatsAppCredentials(number);
  const templates = await listWhatsAppTemplates({
    businessAccountId: number.businessAccountId,
    accessToken: credentials.accessToken
  });
  return jsonResponse(event, 200, {
    phoneNumberId,
    businessAccountId: number.businessAccountId,
    templates
  });
}

async function getCustomerSubscription(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) {
    return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  }
  const subscription = workspace.subscription;
  const status = getSubscriptionStatus(subscription);
  const now = Date.now();
  const trialEndsAt = subscription?.trialEndsAt || null;
  const trialEndsAtMs = trialEndsAt ? Date.parse(trialEndsAt) : NaN;
  const remainingMs = status === "trialing" && Number.isFinite(trialEndsAtMs)
    ? Math.max(0, trialEndsAtMs - now)
    : 0;
  return jsonResponse(event, 200, {
    workspaceId: workspace.workspaceId,
    planId: subscription?.planId || null,
    status,
    trialStartedAt: subscription?.trialStartedAt || null,
    trialEndsAt,
    remainingSeconds: Math.ceil(remainingMs / 1000),
    currentPeriodEndsAt: subscription?.currentPeriodEndsAt || null,
    entitled: isSubscriptionEntitled(subscription)
  });
}

async function getMyWorkspace(event) {
  const customer = await authenticateCustomer(event);
  const workspace = await getWorkspaceForUser(customer.sub);
  if (!workspace) {
    return jsonResponse(event, 404, { error: "Customer workspace is not provisioned yet." });
  }
  const subscriptionStatus = getSubscriptionStatus(workspace.subscription);
  const whatsappNumbers = await listWhatsAppNumbersForWorkspace(workspace.workspaceId);
  return jsonResponse(event, 200, {
    workspace: { ...workspace, subscriptionStatus },
    whatsappNumbers: whatsappNumbers.map(({ phoneNumberId, businessAccountId, status }) => ({
      phoneNumberId,
      ...(businessAccountId ? { businessAccountId } : {}),
      status
    }))
  });
}

async function getConnectionStatus(event) {
  await authenticateOwner(event);
  const whatsapp = await checkWhatsAppConnection();
  let dynamodb;
  try {
    await getDynamoChat("000000000000");
    dynamodb = { configured: true, table: process.env.DYNAMODB_TABLE || "JoyInboxMessages" };
  } catch (error) {
    if (error.name === "ResourceNotFoundException") {
      dynamodb = { configured: false, error: "DynamoDB table was not found." };
    } else if (error.name === "ValidationException" && /key/i.test(error.message || "")) {
      dynamodb = { configured: true, error: "DynamoDB table key schema does not match PK/SK." };
    } else {
      dynamodb = { configured: Boolean(process.env.DYNAMODB_TABLE), error: String(error.message || "DynamoDB check failed.").slice(0, 200) };
    }
  }
  return jsonResponse(event, 200, {
    whatsapp,
    dynamodb,
    mediaStorage: { configured: Boolean(process.env.S3_MEDIA_BUCKET) },
    checkedAt: new Date().toISOString()
  });
}

async function getGreetingSettings(event) {
  const owner = await authenticateOwner(event);
  const data = await getDynamoGreetingSettings(owner.uid);
  return jsonResponse(event, 200, {
    enabled: Boolean(data.enabled),
    text: String(data.text || ""),
    trigger: "first_inbound"
  });
}

async function saveGreetingSettings(event) {
  const owner = await authenticateOwner(event);
  const body = parseBody(event);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof body.enabled !== "boolean" ||
    typeof body.text !== "string"
  ) {
    return jsonResponse(event, 400, {
      error: "Greeting enabled state and text are required."
    });
  }

  const text = body.text.trim();
  if (text.length > 1024 || (body.enabled && !text)) {
    return jsonResponse(event, 400, {
      error: "Enabled greetings require text of at most 1024 characters."
    });
  }

  await saveDynamoGreetingSettings(owner.uid, { enabled: body.enabled, text });

  return jsonResponse(event, 200, {
    success: true,
    enabled: body.enabled,
    text,
    trigger: "first_inbound"
  });
}

exports.handler = async (event) => {
  const method = getMethod(event);
  const path = getPath(event);

  if (method === "OPTIONS") {
    return emptyResponse(event, 204);
  }

  if (method === "GET" && path.endsWith("/webhook")) {
    const result = await verifyWebhook(event);

    return textResponse(
      event,
      result.statusCode,
      result.body
    );
  }

  if (method === "POST" && path.endsWith("/webhook")) {
    const result = await receiveWebhook(event);

    return textResponse(
      event,
      result.statusCode,
      result.body
    );
  }

  if (method === "POST" && path.endsWith("/send")) {
    const startedAt = Date.now();
    try {
      return await sendMessage(event);
    } catch (error) {
      console.error("Send message error:", error);

      return jsonResponse(
        event,
        error.statusCode || 500,
        {
          error: error.statusCode
            ? error.message
            : error.message || "Message could not be sent.",
          retryable: error.retryable ?? !error.definitive
        }
      );
    } finally {
      logLatency("lambda_send_ms", startedAt);
    }
  }

  if (method === "POST" && path.endsWith("/fcm-tokens/register")) {
    try {
      return await registerFcmToken(event);
    } catch (error) {
      console.error("Register FCM token error:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode
          ? error.message
          : "Push notification registration could not be completed."
      });
    }
  }

  if (method === "POST" && path.endsWith("/fcm-tokens/remove")) {
    try {
      return await removeFcmToken(event);
    } catch (error) {
      console.error("Remove FCM token error:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode
          ? error.message
          : "Push notification registration could not be removed."
      });
    }
  }

  if (method === "POST" && path.endsWith("/chat-state")) {
    try {
      return await updateChatState(event);
    } catch (error) {
      console.error("Update chat state error:", error);

      return jsonResponse(
        event,
        error.statusCode || 500,
        {
          error: error.statusCode
            ? error.message
            : "Conversation could not be updated."
        }
      );
    }
  }

  if (method === "POST" && path.endsWith("/message-state")) {
    try {
      return await updateMessageState(event);
    } catch (error) {
      console.error("Update message state error:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Message could not be updated."
      });
    }
  }

  if (method === "POST" && path.endsWith("/delete-messages")) {
    try {
      return await deleteMessages(event);
    } catch (error) {
      console.error("Delete messages error:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Messages could not be deleted."
      });
    }
  }

  if (method === "POST" && path.endsWith("/delete-chats")) {
    try {
      return await deleteChats(event);
    } catch (error) {
      console.error("Delete chats error:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode
          ? error.message
          : "Selected conversations could not be deleted."
      });
    }
  }

  if (method === "POST" && path.endsWith("/send-media")) {
    const startedAt = Date.now();
    try {
      return await sendMediaMessage(event);
    } catch (error) {
      console.error("Send media message error:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode
          ? error.message
          : error.message || "Media message could not be sent.",
        retryable: error.retryable ?? !error.definitive
      });
    } finally {
      logLatency("lambda_send_ms", startedAt, { media: true });
    }
  }

  if (method === "GET" && path.endsWith("/quick-replies")) {
    try { return await getQuickReplies(event); }
    catch (error) { console.error("Load Quick Replies failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Quick Replies could not be loaded." }); }
  }

  if (method === "POST" && path.endsWith("/quick-replies")) {
    try { return await saveQuickReply(event); }
    catch (error) { console.error("Save Quick Reply failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Quick Reply could not be saved." }); }
  }

  if (method === "DELETE" && path.endsWith("/quick-replies")) {
    try { return await removeQuickReply(event); }
    catch (error) { console.error("Delete Quick Reply failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Quick Reply could not be deleted." }); }
  }

  if (method === "GET" && path.endsWith("/contacts")) {
    try {
      return await getContacts(event);
    } catch (error) {
      console.error("Load contacts failed:", error);
      return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Contacts could not be loaded." });
    }
  }

  if (method === "POST" && path.endsWith("/contacts")) {
    try {
      return await saveContact(event);
    } catch (error) {
      console.error("Save contact failed:", error);
      return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Contact could not be saved." });
    }
  }
  if (method === "DELETE" && path.endsWith("/contacts")) {
    try {
      return await removeContact(event);
    } catch (error) {
      console.error("Delete contact failed:", error);
      return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Contact could not be deleted." });
    }
  }

  if (method === "GET" && path.endsWith("/chats")) {
    try { return await getChats(event); }
    catch (error) { console.error("Load chats failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Chats could not be loaded." }); }
  }

  if (method === "GET" && path.endsWith("/messages")) {
    try {
      return await getMessages(event);
    } catch (error) {
      console.error("Load messages failed:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Messages could not be loaded."
      });
    }
  }

  if (method === "GET" && path.endsWith("/media")) {
    try {
      return await retrieveMessageMedia(event);
    } catch (error) {
      console.error("Retrieve media error:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode
          ? error.message
          : "Media could not be retrieved."
      });
    }
  }

  if (method === "POST" && path.endsWith("/customer/whatsapp/connect")) {
    try { return await connectCustomerWhatsAppRoute(event); }
    catch (error) {
      console.error("Customer WhatsApp onboarding failed:", { message: error.message, statusCode: error.statusCode });
      return jsonResponse(event, error.statusCode || 502, {
        error: error.statusCode ? error.message : "WhatsApp account could not be connected."
      });
    }
  }

  if (method === "GET" && path.endsWith("/customer/media")) {
    try { return await retrieveCustomerMessageMedia(event); }
    catch (error) {
      console.error("Retrieve customer media failed:", { message: error.message });
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Customer media could not be retrieved."
      });
    }
  }

  if (method === "POST" && path.endsWith("/customer/send-template")) {
    try { return await sendCustomerTemplateMessage(event); }
    catch (error) {
      console.error("Send customer template failed:", { message: error.message, statusCode: error.statusCode });
      return jsonResponse(event, error.statusCode || 502, {
        error: error.statusCode ? error.message : "WhatsApp template could not be sent.",
        retryable: error.retryable ?? !error.definitive
      });
    }
  }

  if (method === "POST" && path.endsWith("/customer/send-media")) {
    try { return await sendCustomerMediaMessage(event); }
    catch (error) {
      console.error("Send customer media failed:", { message: error.message, statusCode: error.statusCode });
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Customer media could not be sent.",
        retryable: error.retryable ?? !error.definitive
      });
    }
  }

  if (method === "POST" && path.endsWith("/customer/send")) {
    try { return await sendCustomerMessage(event); }
    catch (error) {
      console.error("Send customer message failed:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Customer message could not be sent.",
        retryable: error.retryable ?? !error.definitive
      });
    }
  }

  if (method === "GET" && path.endsWith("/customer/contacts")) {
    try { return await getCustomerContacts(event); }
    catch (error) { console.error("Load customer contacts failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Customer contacts could not be loaded." }); }
  }

  if (method === "POST" && path.endsWith("/customer/contacts")) {
    try { return await saveCustomerContact(event); }
    catch (error) { console.error("Save customer contact failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Customer contact could not be saved." }); }
  }

  if (method === "DELETE" && path.endsWith("/customer/contacts")) {
    try { return await removeCustomerContact(event); }
    catch (error) { console.error("Delete customer contact failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Customer contact could not be deleted." }); }
  }

  if (method === "GET" && path.endsWith("/customer/quick-replies")) {
    try { return await getCustomerQuickReplies(event); }
    catch (error) { console.error("Load customer Quick Replies failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Quick Replies could not be loaded." }); }
  }

  if (method === "POST" && path.endsWith("/customer/quick-replies")) {
    try { return await saveCustomerQuickReply(event); }
    catch (error) { console.error("Save customer Quick Reply failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Quick Reply could not be saved." }); }
  }

  if (method === "DELETE" && path.endsWith("/customer/quick-replies")) {
    try { return await removeCustomerQuickReply(event); }
    catch (error) { console.error("Delete customer Quick Reply failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Quick Reply could not be deleted." }); }
  }

  if (method === "POST" && path.endsWith("/customer/message-state")) {
    try { return await updateCustomerMessageState(event); }
    catch (error) { console.error("Update customer message state failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Message could not be updated." }); }
  }
  if (method === "POST" && path.endsWith("/customer/delete-messages")) {
    try { return await deleteCustomerMessages(event); }
    catch (error) { console.error("Delete customer messages failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Messages could not be deleted." }); }
  }
  if (method === "POST" && path.endsWith("/customer/delete-chats")) {
    try { return await deleteCustomerChats(event); }
    catch (error) { console.error("Delete customer chats failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Conversations could not be deleted." }); }
  }
  if (method === "POST" && path.endsWith("/customer/chat-state")) {
    try { return await updateCustomerChatState(event); }
    catch (error) { console.error("Update customer chat state failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Conversation could not be updated." }); }
  }

  if (method === "GET" && path.endsWith("/customer/chats")) {
    try { return await getCustomerChats(event); }
    catch (error) {
      console.error("Load customer chats failed:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Customer conversations could not be loaded."
      });
    }
  }

  if (method === "GET" && path.endsWith("/customer/messages")) {
    try { return await getCustomerMessages(event); }
    catch (error) {
      console.error("Load customer messages failed:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Customer messages could not be loaded."
      });
    }
  }

  if (method === "GET" && path.endsWith("/customer/templates")) {
    try { return await getCustomerTemplates(event); }
    catch (error) {
      console.error("Load customer WhatsApp templates failed:", { message: error.message, statusCode: error.statusCode, metaCode: error.metaCode });
      return jsonResponse(event, error.statusCode || 502, {
        error: error.statusCode ? error.message : "WhatsApp templates could not be loaded."
      });
    }
  }

  if (method === "GET" && path.endsWith("/customer/subscription")) {
    try {
      return await getCustomerSubscription(event);
    } catch (error) {
      console.error("Load customer subscription failed:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Customer subscription could not be loaded."
      });
    }
  }

  if (method === "GET" && path.endsWith("/me/workspace")) {
    try {
      return await getMyWorkspace(event);
    } catch (error) {
      console.error("Load customer workspace failed:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Customer workspace could not be loaded."
      });
    }
  }

  if (method === "GET" && path.endsWith("/status")) {
    try {
      return await getConnectionStatus(event);
    } catch (error) {
      console.error("Connection diagnostics failed:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode
          ? error.message
          : "Connection diagnostics could not be completed."
      });
    }
  }

  if (method === "GET" && path.endsWith("/greeting-settings")) {
    try {
      return await getGreetingSettings(event);
    } catch (error) {
      console.error("Load greeting settings failed:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode
          ? error.message
          : "Greeting settings could not be loaded."
      });
    }
  }

  if (method === "POST" && path.endsWith("/greeting-settings")) {
    try {
      return await saveGreetingSettings(event);
    } catch (error) {
      console.error("Save greeting settings failed:", error);
      return jsonResponse(event, error.statusCode || 500, {
        error: error.statusCode
          ? error.message
          : "Greeting settings could not be saved."
      });
    }
  }

  return jsonResponse(event, 404, {
    error: "Route not found."
  });
};
