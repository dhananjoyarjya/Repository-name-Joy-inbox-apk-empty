
const crypto = require("crypto");
const { CognitoIdentityProviderClient, AdminCreateUserCommand, AdminDisableUserCommand } = require("@aws-sdk/client-cognito-identity-provider");
const { getFirebaseAdmin } = require("./firebase");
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
  checkWhatsAppConnection,
  listWhatsAppTemplates,
  sendWhatsAppTemplate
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
const { getSubscriptionOverview, startTrial, reserveOutboundMessage } = require("./subscription");
const { getTenantWhatsAppCredentials, getTenantWhatsAppConnection } = require("./whatsappConnections");
const { exchangeEmbeddedSignup } = require("./metaEmbeddedSignup");
const { verifyRazorpaySignature, grantFreeAccess, revokeFreeAccess, listCustomers } = require("./billing");
const { getRawBody } = require("./security");
const { createSubscription, cancelSubscription, processVerifiedWebhook, verifySubscriptionCheckout, verifyCheckoutWithRazorpay } = require("./razorpay");
const { listChats, listMessages, getChat, findMessage, saveMessage, saveChat, claimSendRequest: claimAwsSendRequest, updateSendRequest, removeChat, markChatDeleted, updateChatFields, updateMessageById, deleteMessageById, getSetting, saveSetting, listNamedRecords, getNamedRecord, saveNamedRecord, deleteNamedRecord } = require("./awsRepository");
const {
  getDeviceId,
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

async function authenticateOwner(event) {
  const authorization = getHeader(event, "authorization");

  if (!authorization || !authorization.startsWith("Bearer ")) {
    const error = new Error("Authentication required.");
    error.statusCode = 401;
    throw error;
  }

  const idToken = authorization.slice(7).trim();

  if (!idToken) {
    const error = new Error("Firebase ID token is missing.");
    error.statusCode = 401;
    throw error;
  }

  if (process.env.AUTH_PROVIDER === "cognito") {
    const { verifyCognitoIdToken, assertCognitoOwner } = require("./cognitoAuth");
    let claims;
    try {
      claims = await verifyCognitoIdToken(idToken);
    } catch (error) {
      const authenticationError = new Error("Cognito ID token is invalid or expired.");
      authenticationError.statusCode = 401;
      throw authenticationError;
    }
    return assertCognitoOwner(claims);
  }

  const admin = getFirebaseAdmin();
  let decoded;
  try {
    decoded = await admin.auth().verifyIdToken(idToken);
  } catch (error) {
    const authenticationError = new Error("Firebase ID token is invalid or expired.");
    authenticationError.statusCode = 401;
    throw authenticationError;
  }

  if (decoded.uid !== OWNER_UID) {
    const error = new Error("You are not authorized.");
    error.statusCode = 403;
    throw error;
  }

  return { ...decoded, role: "owner" };
}

function requireOwnerRole(owner) {
  if (owner.role !== "owner") { const error = new Error("Only the workspace owner can manage team members."); error.statusCode = 403; throw error; }
}

function requireAdminRole(owner) {
  if (!["owner", "admin"].includes(owner.role)) { const error = new Error("An admin role is required for this action."); error.statusCode = 403; throw error; }
}

function decodePageCursor(value) {
  if (!value) return undefined;
  if (typeof value !== "string" || value.length > 4096) { const error = new Error("Invalid pagination cursor."); error.statusCode = 400; throw error; }
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!parsed || typeof parsed.PK !== "string" || typeof parsed.SK !== "string") throw new Error("Invalid cursor");
    return parsed;
  } catch { const error = new Error("Invalid pagination cursor."); error.statusCode = 400; throw error; }
}

async function getAwsChats(event) {
  const owner = await authenticateOwner(event);
  const params = event.queryStringParameters || {};
  const page = await listChats(owner.uid || owner.sub, { limit: Math.min(Math.max(Number(params.limit) || 50, 1), 100), exclusiveStartKey: decodePageCursor(params.cursor) });
  return jsonResponse(event, 200, { chats: page.items.map(({ PK, SK, entityType, ...chat }) => ({ ...chat, id: chat.chatId })), nextCursor: page.lastEvaluatedKey ? Buffer.from(JSON.stringify(page.lastEvaluatedKey)).toString("base64url") : null });
}

async function getAwsMessages(event) {
  const owner = await authenticateOwner(event);
  const params = event.queryStringParameters || {};
  const chatId = normalizePhoneNumber(params.chatId);
  if (!chatId) return jsonResponse(event, 400, { error: "A valid chatId is required." });
  const page = await listMessages(owner.uid || owner.sub, chatId, { limit: Math.min(Math.max(Number(params.limit) || 50, 1), 100), ascending: params.order === "asc", exclusiveStartKey: decodePageCursor(params.cursor) });
  return jsonResponse(event, 200, { messages: page.items.map(({ PK, SK, entityType, ...message }) => ({ ...message, id: message.messageId })), nextCursor: page.lastEvaluatedKey ? Buffer.from(JSON.stringify(page.lastEvaluatedKey)).toString("base64url") : null });
}

async function getAwsChatById(event) {
  const owner = await authenticateOwner(event);
  const chatId = normalizePhoneNumber((event.queryStringParameters || {}).chatId);
  if (!chatId) return jsonResponse(event, 400, { error: "A valid chatId is required." });
  const chat = await getChat(owner.uid || owner.sub, chatId);
  if (!chat) return jsonResponse(event, 404, { error: "Conversation was not found." });
  const { PK, SK, entityType, ...data } = chat;
  return jsonResponse(event, 200, { chat: { ...data, id: data.chatId } });
}

async function getAwsMessageById(event) {
  const owner = await authenticateOwner(event);
  const params = event.queryStringParameters || {};
  const chatId = normalizePhoneNumber(params.chatId);
  const messageId = String(params.messageId || "");
  if (!chatId || !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) return jsonResponse(event, 400, { error: "Valid chatId and messageId are required." });
  const message = await findMessage(owner.uid || owner.sub, chatId, messageId);
  if (!message) return jsonResponse(event, 404, { error: "Message was not found." });
  const { PK, SK, entityType, ...data } = message;
  return jsonResponse(event, 200, { message: { ...data, id: data.messageId } });
}

function decodePageCursor(value) {
  if (!value) return undefined;
  if (typeof value !== "string" || value.length > 2048) throw new Error("Invalid page cursor.");
  try { const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")); if (!parsed || typeof parsed.PK !== "string" || typeof parsed.SK !== "string") throw new Error("Invalid cursor."); return parsed; }
  catch { const error = new Error("Invalid page cursor."); error.statusCode = 400; throw error; }
}

function encodePageCursor(value) { return value ? Buffer.from(JSON.stringify(value)).toString("base64url") : null; }

async function getContacts(event) {
  const owner = await authenticateOwner(event);
  const params = event.queryStringParameters || {};
  const page = await listNamedRecords(owner.uid || owner.sub, "CONTACT", { limit: Math.min(Number(params.limit) || 100, 100), ascending: true, exclusiveStartKey: decodePageCursor(params.cursor) });
  const contacts = page.items.map(({ PK, SK, entityType, ...item }) => item).sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  return jsonResponse(event, 200, { contacts, nextCursor: encodePageCursor(page.lastEvaluatedKey) });
}

async function saveContactApi(event) {
  const owner = await authenticateOwner(event);
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse(event, 400, { error: "A contact object is required." });
  const phone = String(body.phone || "").trim();
  const phoneId = phone.replace(/^\+/, "");
  const name = String(body.name || "").trim();
  const email = String(body.email || "").trim();
  const notes = String(body.notes || "").trim();
  if (!/^\+[1-9]\d{6,14}$/.test(phone) || !name || name.length > 100 || email.length > 254 || notes.length > 1000 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return jsonResponse(event, 400, { error: "Valid phone, name, email and notes are required." });
  const source = body.source === "whatsapp" ? "whatsapp" : "local";
  const existingId = body.existingId ? String(body.existingId) : "";
  if (existingId && !/^\d{6,20}$/.test(existingId)) return jsonResponse(event, 400, { error: "Invalid existing contact ID." });
  const currentContact = await getNamedRecord(owner.uid || owner.sub, "CONTACT", phoneId);
  await saveNamedRecord(owner.uid || owner.sub, "CONTACT", phoneId, { name, phone, email, notes, source, createdAt: currentContact?.createdAt || body.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() });
  if (existingId && existingId !== phoneId) await deleteNamedRecord(owner.uid || owner.sub, "CONTACT", existingId);
  return jsonResponse(event, 200, { success: true, id: phoneId });
}

async function deleteContactApi(event) {
  const owner = await authenticateOwner(event);
  const body = parseBody(event);
  const contactId = String(body.contactId || "");
  if (!/^\d{6,20}$/.test(contactId)) return jsonResponse(event, 400, { error: "A valid contact ID is required." });
  const deleted = await deleteNamedRecord(owner.uid || owner.sub, "CONTACT", contactId);
  return jsonResponse(event, deleted ? 200 : 404, { success: deleted });
}

async function getQuickReplies(event) {
  const owner = await authenticateOwner(event);
  const page = await listNamedRecords(owner.uid || owner.sub, "QUICK_REPLY", { limit: 100, ascending: false });
  const replies = page.items.map(({ PK, SK, entityType, ...item }) => item).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return jsonResponse(event, 200, { replies });
}

async function saveQuickReplyApi(event) {
  const owner = await authenticateOwner(event);
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse(event, 400, { error: "A quick reply object is required." });
  const id = body.replyId ? String(body.replyId) : crypto.randomUUID();
  const title = String(body.title || "").trim();
  const shortcut = String(body.shortcut || "").trim().replace(/^\/+/, "").toLowerCase();
  const message = String(body.message || "").trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !title || !message || title.length > 60 || shortcut.length > 30 || message.length > 4096 || (shortcut && !/^[a-z0-9_-]+$/.test(shortcut))) return jsonResponse(event, 400, { error: "Valid title, shortcut and message are required." });
  const current = await getNamedRecord(owner.uid || owner.sub, "QUICK_REPLY", id);
  await saveNamedRecord(owner.uid || owner.sub, "QUICK_REPLY", id, { title, shortcut, message, createdAt: current?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() });
  return jsonResponse(event, 200, { success: true, id });
}

async function deleteQuickReplyApi(event) {
  const owner = await authenticateOwner(event);
  const body = parseBody(event);
  const replyId = String(body.replyId || "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(replyId)) return jsonResponse(event, 400, { error: "A valid quick reply ID is required." });
  const deleted = await deleteNamedRecord(owner.uid || owner.sub, "QUICK_REPLY", replyId);
  return jsonResponse(event, deleted ? 200 : 404, { success: deleted });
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

  const deviceId = getDeviceId(body.installationId);
  await saveNamedRecord(owner.uid || owner.sub, "DEVICE", deviceId, { token: body.token, installationId: body.installationId, updatedAt: new Date().toISOString() });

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

  await deleteNamedRecord(owner.uid || owner.sub, "DEVICE", getDeviceId(body.installationId));
  return jsonResponse(event, 200, { success: true });
}

async function sendMessage(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid || owner.sub;
  const body = parseBody(event);

  const to = normalizePhoneNumber(body.to);
  const messageText = String(body.text || "").trim();
  const chatId = normalizePhoneNumber(body.chatId || to);

  if (!to || !messageText || !chatId || to !== chatId) {
    return jsonResponse(event, 400, { error: "Valid to, chatId and text are required." });
  }
  if (messageText.length > 4096) {
    return jsonResponse(event, 400, { error: "Message is too long." });
  }

  const clientMessageId = getClientMessageId(body.clientMessageId);
  let replyContext = null;
  if (body.replyToMessageId || body.contextMessageId) {
    const requestedId = body.replyToMessageId || body.contextMessageId;
    if (
      typeof requestedId !== "string" ||
      !/^[A-Za-z0-9._:-]{1,256}$/.test(requestedId) ||
      (body.replyToMessageId && body.contextMessageId && body.replyToMessageId !== body.contextMessageId)
    ) {
      return jsonResponse(event, 400, { error: "A valid reply message ID is required." });
    }
    const original = await findMessage(ownerId, chatId, requestedId);
    if (!original) {
      return jsonResponse(event, 404, { error: "The message being replied to was not found." });
    }
    replyContext = {
      messageDocumentId: original.messageId || original.id,
      contextMessageId: original.messageId || original.id,
      text: String(original.text || ""),
      sender: original.direction === "outgoing" ? "You" : String(original.sender || chatId),
      type: String(original.type || "unknown")
    };
  }

  const payloadHash = hashSendPayload({
    to,
    text: messageText,
    source: body.source === "quick_reply" ? "quick_reply" : "manual",
    contextMessageId: replyContext?.contextMessageId || null
  });
  const claimStartedAt = Date.now();
  const claim = await claimAwsSendRequest(ownerId, chatId, clientMessageId, payloadHash);
  logLatency("dynamodb_send_claim_ms", claimStartedAt);

  if (claim.state === "completed") {
    return jsonResponse(event, 200, { success: true, messageId: claim.messageId, clientMessageId });
  }
  if (claim.state === "pending") {
    return jsonResponse(event, 202, { success: true, pending: true, clientMessageId });
  }

  let quotaReservation = null;
  try {
    if (owner.subscriptionEnforced) quotaReservation = await reserveOutboundMessage(ownerId);
  } catch (error) {
    await updateSendRequest(ownerId, chatId, clientMessageId, { status: "failed", error: String(error.message || "Subscription quota check failed.").slice(0, 300) });
    throw error;
  }

  let result;
  try {
    const credentials = owner.subscriptionEnforced ? await getTenantWhatsAppCredentials(ownerId) : undefined;
    result = await sendWhatsAppText(to, messageText, replyContext?.contextMessageId, credentials);
  } catch (error) {
    if (error?.definitive) {
      if (quotaReservation) await quotaReservation.release().catch((releaseError) => console.error("Message quota refund failed:", releaseError));
      await updateSendRequest(ownerId, chatId, clientMessageId, {
        status: "failed",
        error: String(error.message || "Message could not be sent.").slice(0, 300)
      });
    }
    throw error;
  }

  const timestamp = new Date();
  await saveMessage(ownerId, chatId, {
    messageId: result.messageId,
    clientMessageId,
    direction: "outgoing",
    type: "text",
    text: messageText,
    timestamp,
    status: "sending",
    source: body.source === "quick_reply" ? "quick_reply" : "manual",
    ...(replyContext ? {
      replyToMessageId: replyContext.messageDocumentId,
      replyToMessageText: replyContext.text,
      replyToMessageSender: replyContext.sender,
      replyToMessageType: replyContext.type
    } : {}),
    sender: "owner"
  });
  await saveChat(ownerId, chatId, {
    customerPhone: chatId,
    lastMessage: messageText,
    lastMessageAt: timestamp.toISOString(),
    lastMessageDirection: "outgoing"
  });
  await updateSendRequest(ownerId, chatId, clientMessageId, {
    status: "completed",
    messageId: result.messageId
  });

  return jsonResponse(event, 200, { success: true, messageId: result.messageId, clientMessageId });
}

async function updateChatState(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid || owner.sub;
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse(event, 400, { error: "A chat state object is required." });
  const chatId = normalizePhoneNumber(body.chatId);
  const fields = ["pinned", "archived", "markRead"];
  if (typeof body.chatId !== "string" || !/^\+?\d{6,20}$/.test(body.chatId) || !chatId) return jsonResponse(event, 400, { error: "A valid chatId is required." });
  const updates = {};
  for (const field of fields) {
    if (Object.hasOwn(body, field)) {
      if (typeof body[field] !== "boolean") return jsonResponse(event, 400, { error: field + " must be a boolean." });
      if (field === "markRead") { if (body.markRead) { updates.unreadCount = 0; updates.lastReadAt = new Date().toISOString(); } }
      else updates[field] = body[field];
    }
  }
  if (Object.keys(body).some((field) => !["chatId", ...fields].includes(field))) return jsonResponse(event, 400, { error: "Unsupported chat state field." });
  if (Object.keys(updates).length === 0) return jsonResponse(event, 400, { error: "At least one chat state update is required." });
  const updated = await updateChatFields(ownerId, chatId, updates);
  if (!updated) return jsonResponse(event, 404, { error: "Conversation was not found." });
  return jsonResponse(event, 200, { success: true });
}

async function updateMessageState(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid || owner.sub;
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 3 || typeof body.chatId !== "string" || !/^\d{6,20}$/.test(body.chatId) || typeof body.messageId !== "string" || !/^[A-Za-z0-9._:-]{1,256}$/.test(body.messageId) || typeof body.pinned !== "boolean") {
    return jsonResponse(event, 400, { error: "Valid chatId, messageId, and pinned fields are required." });
  }
  const updated = await updateMessageById(ownerId, body.chatId, body.messageId, { pinned: body.pinned, pinnedAt: body.pinned ? new Date().toISOString() : null });
  if (!updated) return jsonResponse(event, 404, { error: "Message was not found." });
  return jsonResponse(event, 200, { success: true });
}

async function deleteMessages(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid || owner.sub;
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 2 || typeof body.chatId !== "string" || !/^\d{6,20}$/.test(body.chatId) || !Array.isArray(body.messageIds) || body.messageIds.length < 1 || body.messageIds.length > 50 || body.messageIds.some((id) => typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,256}$/.test(id)) || new Set(body.messageIds).size !== body.messageIds.length) {
    return jsonResponse(event, 400, { error: "Provide a valid chat ID and 1 to 50 unique message IDs." });
  }
  const chat = await getChat(ownerId, body.chatId);
  if (!chat) return jsonResponse(event, 404, { error: "Conversation was not found." });
  const deletedMessageIds = [];
  for (const messageId of body.messageIds) {
    const deleted = await deleteMessageById(ownerId, body.chatId, messageId);
    if (!deleted) return jsonResponse(event, 404, { error: "One or more selected messages were not found in this conversation." });
    if (typeof deleted.mediaStoragePath === "string") {
      try { await deleteMessageMedia(deleted.mediaStoragePath, ownerId); }
      catch (error) { console.error("Deleted message media cleanup failed:", error); }
    }
    deletedMessageIds.push(messageId);
  }
  return jsonResponse(event, 200, { success: true, deletedMessageIds });
}

async function deleteChats(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid || owner.sub;
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 || !Array.isArray(body.chatIds) || body.chatIds.length < 1 || body.chatIds.length > 50 || body.chatIds.some((chatId) => typeof chatId !== "string" || !/^\d{6,20}$/.test(chatId)) || new Set(body.chatIds).size !== body.chatIds.length) {
    return jsonResponse(event, 400, { error: "Provide 1 to 50 unique valid chat IDs." });
  }
  const deletedChatIds = [];
  const errors = [];
  for (const chatId of body.chatIds) {
    try {
      await markChatDeleted(ownerId, chatId, { deletedAt: new Date().toISOString(), deleting: true });
      let cursor;
      do {
        const page = await listMessages(ownerId, chatId, { limit: 100, exclusiveStartKey: cursor });
        for (const item of page.items) {
          if (typeof item.mediaStoragePath === "string") {
            try { await deleteMessageMedia(item.mediaStoragePath, ownerId); }
            catch (cleanupError) { console.error("Chat media cleanup failed:", cleanupError); }
          }
        }
        cursor = page.lastEvaluatedKey;
      } while (cursor);
      await removeChat(ownerId, chatId);
      await markChatDeleted(ownerId, chatId, { deletedAt: new Date().toISOString(), deleting: false });
      deletedChatIds.push(chatId);
    } catch (error) {
      console.error("DynamoDB chat deletion failed for " + chatId + ":", error);
      errors.push({ chatId, error: "Conversation could not be deleted." });
    }
  }
  return jsonResponse(event, errors.length ? 207 : 200, { deletedChatIds, errors });
}

async function sendMediaMessage(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid || owner.sub;
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse(event, 400, { error: "A media message object is required." });
  const to = normalizePhoneNumber(body.to);
  const chatId = normalizePhoneNumber(body.chatId);
  if (typeof body.to !== "string" || typeof body.chatId !== "string" || !/^\+?\d{6,20}$/.test(body.to) || !/^\+?\d{6,20}$/.test(body.chatId) || !to || to !== chatId) return jsonResponse(event, 400, { error: "Valid matching to and chatId values are required." });
  let replyContext = null;
  if (body.replyToMessageId || body.contextMessageId) {
    const requestedId = body.replyToMessageId || body.contextMessageId;
    if (typeof requestedId !== "string" || !/^[A-Za-z0-9._:-]{1,256}$/.test(requestedId) || (body.replyToMessageId && body.contextMessageId && body.replyToMessageId !== body.contextMessageId)) return jsonResponse(event, 400, { error: "A valid reply message ID is required." });
    const original = await findMessage(ownerId, chatId, requestedId);
    if (!original) return jsonResponse(event, 404, { error: "The message being replied to was not found." });
    replyContext = { messageDocumentId: original.messageId || original.id, contextMessageId: original.messageId || original.id, text: String(original.text || ""), sender: original.direction === "outgoing" ? "You" : String(original.sender || chatId), type: String(original.type || "unknown") };
  }
  const clientMessageId = getClientMessageId(body.clientMessageId);
  const encoded = String(body.fileBase64 || "");
  const maxEncodedLength = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4;
  if (!encoded || encoded.length > maxEncodedLength || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return jsonResponse(event, 400, { error: "Media payload is invalid or exceeds 3 MB." });
  const buffer = Buffer.from(encoded, "base64");
  if (buffer.toString("base64") !== encoded) return jsonResponse(event, 400, { error: "Media payload is not valid base64." });
  let mimeType;
  try { mimeType = validateMedia(body.mimeType, buffer.length, MAX_UPLOAD_BYTES); }
  catch (error) { return jsonResponse(event, 400, { error: error.message }); }
  const type = mimeType.startsWith("image/") ? "image" : mimeType.startsWith("video/") ? "video" : mimeType.startsWith("audio/") ? "audio" : "document";
  if (body.type !== type) return jsonResponse(event, 400, { error: "File type does not match the selected attachment type." });
  const caption = String(body.caption || "").trim();
  const filename = String(body.filename || "attachment").replace(/[\\/\r\n]/g, "_").slice(0, 180);
  if (caption.length > 1024) return jsonResponse(event, 400, { error: "Caption is too long (maximum 1024 characters)." });
  if (type === "audio" && caption) return jsonResponse(event, 400, { error: "WhatsApp audio messages do not support captions." });
  const payloadHash = hashSendPayload({ to, type, caption, filename, mimeType, source: body.source === "quick_reply" ? "quick_reply" : "manual", contextMessageId: replyContext?.contextMessageId || null, contentHash: crypto.createHash("sha256").update(buffer).digest("hex") });
  const claim = await claimAwsSendRequest(ownerId, chatId, clientMessageId, payloadHash);
  if (claim.state === "completed") return jsonResponse(event, 200, { success: true, messageId: claim.messageId, clientMessageId });
  if (claim.state === "pending") return jsonResponse(event, 202, { success: true, pending: true, clientMessageId });
  let quotaReservation = null;
  try {
    if (owner.subscriptionEnforced) quotaReservation = await reserveOutboundMessage(ownerId);
  } catch (error) {
    await updateSendRequest(ownerId, chatId, clientMessageId, { status: "failed", error: String(error.message || "Subscription quota check failed.").slice(0, 300) });
    throw error;
  }

  let uploaded;
  let stored;
  let whatsappSendStarted = false;
  let result;
  try {
    const credentials = owner.subscriptionEnforced ? await getTenantWhatsAppCredentials(ownerId) : undefined;
    uploaded = await uploadWhatsAppMedia(buffer, mimeType, filename, credentials);
    stored = await saveMessageMedia(ownerId, chatId, uploaded.mediaId, buffer, mimeType, filename);
    whatsappSendStarted = true;
    result = await sendWhatsAppMedia(to, type, uploaded.mediaId, caption, filename, replyContext?.contextMessageId, credentials);
  } catch (error) {
    if (stored?.storagePath && (!whatsappSendStarted || error.definitive)) await deleteMessageMedia(stored.storagePath, ownerId).catch((cleanupError) => console.error("Failed to remove unsent S3 media object:", cleanupError));
    if (!whatsappSendStarted) { error.definitive = true; error.retryable = false; }
    if (quotaReservation && (!whatsappSendStarted || error?.definitive)) await quotaReservation.release().catch((releaseError) => console.error("Media quota refund failed:", releaseError));
    if (error?.definitive) await updateSendRequest(ownerId, chatId, clientMessageId, { status: "failed", error: String(error.message || "Media could not be sent.").slice(0, 300) });
    throw error;
  }
  const timestamp = new Date();
  const preview = caption || type[0].toUpperCase() + type.slice(1);
  await saveMessage(ownerId, chatId, { messageId: result.messageId, clientMessageId, direction: "outgoing", type, text: caption, timestamp, status: "sending", source: body.source === "quick_reply" ? "quick_reply" : "manual", sender: "owner", ...(replyContext ? { replyToMessageId: replyContext.messageDocumentId, replyToMessageText: replyContext.text, replyToMessageSender: replyContext.sender, replyToMessageType: replyContext.type } : {}), mediaId: uploaded.mediaId, mediaStoragePath: stored.storagePath, mediaMimeType: stored.mimeType, mediaSize: stored.size, mediaFilename: filename });
  await saveChat(ownerId, chatId, { customerPhone: chatId, lastMessage: preview, lastMessageAt: timestamp.toISOString(), lastMessageDirection: "outgoing" });
  await updateSendRequest(ownerId, chatId, clientMessageId, { status: "completed", messageId: result.messageId });
  return jsonResponse(event, 200, { success: true, messageId: result.messageId, clientMessageId });
}

async function retrieveMessageMedia(event) {
  const owner = await authenticateOwner(event);
  const params = event.queryStringParameters || {};
  const chatId = normalizePhoneNumber(params.chatId);
  const messageId = String(params.messageId || "");
  if (!/^\d{6,20}$/.test(chatId) || !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) return jsonResponse(event, 400, { error: "Valid chatId and messageId are required." });
  const message = await findMessage(owner.uid || owner.sub, chatId, messageId);
  if (!message || !message.mediaStoragePath) return jsonResponse(event, 404, { error: "Media is not available for this message." });
  const media = await getSignedMediaUrl(
    message.mediaStoragePath,
    owner.uid || owner.sub,
    !owner.subscriptionEnforced
  );
  if (!media) return jsonResponse(event, 404, { error: "Stored media could not be found." });
  return jsonResponse(event, 200, media);
}






async function getTeamMembers(event) {
  const owner = await authenticateOwner(event);
  requireOwnerRole(owner);
  const page = await listNamedRecords(owner.uid || owner.sub, "TEAM_MEMBER", { limit: 100, ascending: false });
  const members = page.items.map(({ PK, SK, entityType, ...item }) => item);
  return jsonResponse(event, 200, { members });
}

async function inviteTeamMember(event) {
  const owner = await authenticateOwner(event);
  requireOwnerRole(owner);
  const body = parseBody(event);
  const email = String(body?.email || "").trim().toLowerCase();
  const role = body?.role;
  if (!/^[^\s@]+@[^\s@]+\\.[^\s@]+$/.test(email) || email.length > 254 || !["admin", "agent"].includes(role)) {
    return jsonResponse(event, 400, { error: "Provide a valid email address and admin or agent role." });
  }
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  if (!userPoolId) return jsonResponse(event, 503, { error: "Cognito User Pool ID is not configured." });
  const client = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || "ap-south-1" });
  let created;
  try {
    created = await client.send(new AdminCreateUserCommand({
      UserPoolId: userPoolId,
      Username: email,
      UserAttributes: [{ Name: "email", Value: email }],
      DesiredDeliveryMediums: ["EMAIL"]
    }));
  } catch (error) {
    console.error("Cognito team invitation failed:", error);
    return jsonResponse(event, 502, { error: error.name === "UsernameExistsException" ? "This email already has a Cognito account." : "Cognito could not create the team invitation. Check the Lambda IAM permissions." });
  }
  const sub = created.User?.Attributes?.find((item) => item.Name === "sub")?.Value;
  if (!sub) return jsonResponse(event, 502, { error: "Cognito created the user but did not return a subject ID." });
  const now = new Date().toISOString();
  try {
    await saveNamedRecord(owner.uid || owner.sub, "TEAM_MEMBER", sub, { email, role, status: "active", invitedAt: now, createdAt: now }, { createOnly: true });
  } catch (error) {
    await client.send(new AdminDisableUserCommand({ UserPoolId: userPoolId, Username: email })).catch((rollbackError) => console.error("Could not disable unrecorded team user:", rollbackError));
    throw error;
  }
  return jsonResponse(event, 201, { success: true, member: { sub, email, role, status: "active", invitedAt: now } });
}

async function deactivateTeamMember(event) {
  const owner = await authenticateOwner(event);
  requireOwnerRole(owner);
  const body = parseBody(event);
  const sub = String(body?.memberSub || "");
  if (!/^[0-9a-f-]{36}$/i.test(sub) || sub === process.env.COGNITO_OWNER_SUB) return jsonResponse(event, 400, { error: "A valid team member subject ID is required." });
  const member = await getNamedRecord(owner.uid || owner.sub, "TEAM_MEMBER", sub);
  if (!member) return jsonResponse(event, 404, { error: "Team member was not found." });
  await saveNamedRecord(owner.uid || owner.sub, "TEAM_MEMBER", sub, { ...member, status: "disabled", disabledAt: new Date().toISOString() });
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  if (userPoolId) {
    const client = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || "ap-south-1" });
    await client.send(new AdminDisableUserCommand({ UserPoolId: userPoolId, Username: member.email }));
  }
  return jsonResponse(event, 200, { success: true });
}

async function getWorkflows(event) {
  const owner = await authenticateOwner(event);
  requireAdminRole(owner);
  const page = await listNamedRecords(owner.uid || owner.sub, "WORKFLOW", { limit: 100, ascending: false });
  const workflows = page.items
    .map(({ PK, SK, entityType, ...item }) => item)
    .sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
  return jsonResponse(event, 200, { workflows });
}

async function saveWorkflow(event) {
  const owner = await authenticateOwner(event);
  requireAdminRole(owner);
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse(event, 400, { error: "An automation workflow is required." });
  const id = body.workflowId ? String(body.workflowId) : crypto.randomUUID();
  const name = String(body.name || "").trim();
  const keyword = String(body.keyword || "").trim().toLowerCase();
  const action = body.action;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !name || name.length > 60 || keyword.length > 100 || typeof body.enabled !== "boolean" || body.trigger !== "incoming_message" || !action || typeof action !== "object" || Array.isArray(action)) {
    return jsonResponse(event, 400, { error: "Provide a valid workflow name, enabled state, incoming-message trigger, and action." });
  }
  let normalizedAction;
  if (action.type === "set_status" && ["open", "pending", "resolved"].includes(action.status)) normalizedAction = { type: "set_status", status: action.status };
  else if (action.type === "add_tag" && typeof action.tag === "string" && /^[\p{L}\p{N} _-]{1,24}$/u.test(action.tag.trim())) normalizedAction = { type: "add_tag", tag: action.tag.trim().toLowerCase() };
  else if (action.type === "send_text" && typeof action.text === "string" && action.text.trim() && action.text.trim().length <= 1024) normalizedAction = { type: "send_text", text: action.text.trim() };
  else return jsonResponse(event, 400, { error: "Workflow action must set a valid status, add a tag, or send text up to 1,024 characters." });
  const current = await getNamedRecord(owner.uid || owner.sub, "WORKFLOW", id);
  const now = new Date().toISOString();
  const workflow = { name, enabled: body.enabled, trigger: "incoming_message", keyword, action: normalizedAction, createdAt: current?.createdAt || now, updatedAt: now };
  await saveNamedRecord(owner.uid || owner.sub, "WORKFLOW", id, workflow, { createOnly: !current });
  return jsonResponse(event, 200, { success: true, workflow: { id, ...workflow } });
}

async function deleteWorkflow(event) {
  const owner = await authenticateOwner(event);
  requireAdminRole(owner);
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse(event, 400, { error: "A workflow deletion request is required." });
  const id = String(body.workflowId || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonResponse(event, 400, { error: "A valid workflow ID is required." });
  const deleted = await deleteNamedRecord(owner.uid || owner.sub, "WORKFLOW", id);
  return jsonResponse(event, deleted ? 200 : 404, { success: deleted });
}

async function getWorkspaceAnalytics(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid || owner.sub;
  const chats = [];
  let cursor;
  let pages = 0;
  do {
    const page = await listChats(ownerId, { limit: 100, exclusiveStartKey: cursor });
    chats.push(...page.items);
    cursor = page.lastEvaluatedKey;
    pages += 1;
  } while (cursor && pages < 10);
  const now = Date.now();
  const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
  const counts = {
    conversations: chats.length,
    unreadConversations: chats.filter((chat) => Number(chat.unreadCount || 0) > 0).length,
    unreadMessages: chats.reduce((sum, chat) => sum + Math.max(0, Number(chat.unreadCount || 0)), 0),
    pinned: chats.filter((chat) => chat.pinned === true).length,
    archived: chats.filter((chat) => chat.archived === true).length,
    open: chats.filter((chat) => (chat.status || "open") === "open" && chat.archived !== true).length,
    pending: chats.filter((chat) => chat.status === "pending").length,
    resolved: chats.filter((chat) => chat.status === "resolved").length,
    activeLast7Days: chats.filter((chat) => {
      const value = chat.lastMessageAt instanceof Date ? chat.lastMessageAt.getTime() : new Date(chat.lastMessageAt || 0).getTime();
      return Number.isFinite(value) && value >= sevenDaysAgo && value <= now;
    }).length
  };
  return jsonResponse(event, 200, { counts, partial: Boolean(cursor), generatedAt: new Date().toISOString() });
}

async function getWhatsAppTemplates(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid || owner.sub;
  const credentials = owner.subscriptionEnforced ? await getTenantWhatsAppCredentials(ownerId) : undefined;
  const templates = await listWhatsAppTemplates(credentials);
  return jsonResponse(event, 200, { templates });
}

async function sendTemplateMessage(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid || owner.sub;
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse(event, 400, { error: "A template message request is required." });
  const to = normalizePhoneNumber(body.to);
  const chatId = normalizePhoneNumber(body.chatId || body.to);
  const name = String(body.name || "");
  const language = String(body.language || "");
  const components = body.components === undefined ? [] : body.components;
  if (!to || !chatId || to !== chatId || !/^\d{6,20}$/.test(chatId)) return jsonResponse(event, 400, { error: "A valid matching recipient and conversation are required." });
  if (!Array.isArray(components)) return jsonResponse(event, 400, { error: "Template components must be an array." });
  const clientMessageId = getClientMessageId(body.clientMessageId);
  const payloadHash = hashSendPayload({ to, name, language, components });
  const claim = await claimAwsSendRequest(ownerId, chatId, clientMessageId, payloadHash);
  if (claim.state === "completed") return jsonResponse(event, 200, { success: true, messageId: claim.messageId, clientMessageId });
  if (claim.state === "pending") return jsonResponse(event, 202, { success: true, pending: true, clientMessageId });
  let quotaReservation = null;
  try {
    if (owner.subscriptionEnforced) quotaReservation = await reserveOutboundMessage(ownerId);
  } catch (error) {
    await updateSendRequest(ownerId, chatId, clientMessageId, { status: "failed", error: String(error.message || "Subscription quota check failed.").slice(0, 300) });
    throw error;
  }
  let result;
  try {
    const credentials = owner.subscriptionEnforced ? await getTenantWhatsAppCredentials(ownerId) : undefined;
    result = await sendWhatsAppTemplate(to, name, language, components, credentials);
  } catch (error) {
    if (error?.definitive) {
      if (quotaReservation) await quotaReservation.release().catch((releaseError) => console.error("Template quota refund failed:", releaseError));
      await updateSendRequest(ownerId, chatId, clientMessageId, { status: "failed", error: String(error.message || "Template could not be sent.").slice(0, 300) });
    }
    throw error;
  }
  const timestamp = new Date();
  const preview = "[Template: " + name + "]";
  await saveMessage(ownerId, chatId, {
    messageId: result.messageId, clientMessageId, direction: "outgoing", type: "template",
    text: preview, timestamp, status: "sending", source: "template", sender: "owner",
    templateName: name, templateLanguage: language
  });
  await saveChat(ownerId, chatId, {
    customerPhone: chatId, lastMessage: preview, lastMessageAt: timestamp.toISOString(),
    lastMessageDirection: "outgoing"
  });
  await updateSendRequest(ownerId, chatId, clientMessageId, { status: "completed", messageId: result.messageId });
  return jsonResponse(event, 200, { success: true, messageId: result.messageId, clientMessageId });
}

function validateChatId(value) {
  const chatId = normalizePhoneNumber(value);
  if (!/^\d{6,20}$/.test(chatId)) {
    const error = new Error("A valid conversation phone number is required.");
    error.statusCode = 400;
    throw error;
  }
  return chatId;
}

async function getChatWorkspace(event) {
  const owner = await authenticateOwner(event);
  const chatId = validateChatId((event.queryStringParameters || {}).chatId);
  const chat = await getChat(owner.uid || owner.sub, chatId);
  if (!chat) return jsonResponse(event, 404, { error: "Conversation was not found." });
  const page = await listNamedRecords(owner.uid || owner.sub, "NOTE", { limit: 100, ascending: false });
  const notes = page.items
    .filter((item) => item.chatId === chatId)
    .map(({ PK, SK, entityType, ...item }) => item)
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return jsonResponse(event, 200, {
    chatId,
    status: ["open", "pending", "resolved"].includes(chat.status) ? chat.status : "open",
    tags: Array.isArray(chat.tags) ? chat.tags : [],
    notes
  });
}

async function updateChatWorkspace(event) {
  const owner = await authenticateOwner(event);
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse(event, 400, { error: "Conversation updates are required." });
  const chatId = validateChatId(body.chatId);
  const fields = {};
  if (Object.hasOwn(body, "status")) {
    if (!["open", "pending", "resolved"].includes(body.status)) return jsonResponse(event, 400, { error: "Status must be open, pending, or resolved." });
    fields.status = body.status;
  }
  if (Object.hasOwn(body, "tags")) {
    if (!Array.isArray(body.tags) || body.tags.length > 10 || body.tags.some((tag) => typeof tag !== "string" || !tag.trim() || tag.trim().length > 24 || !/^[\p{L}\p{N} _-]+$/u.test(tag.trim())) ) {
      return jsonResponse(event, 400, { error: "Provide up to 10 valid tags (24 characters maximum each)." });
    }
    fields.tags = [...new Set(body.tags.map((tag) => tag.trim().toLowerCase()))];
  }
  if (!Object.keys(fields).length || Object.keys(body).some((key) => !["chatId", "status", "tags"].includes(key))) {
    return jsonResponse(event, 400, { error: "Provide only a valid status and/or tags update." });
  }
  fields.updatedAt = new Date().toISOString();
  const updated = await updateChatFields(owner.uid || owner.sub, chatId, fields);
  return jsonResponse(event, updated ? 200 : 404, updated ? { success: true, ...fields } : { error: "Conversation was not found." });
}

async function createChatNote(event) {
  const owner = await authenticateOwner(event);
  const body = parseBody(event);
  const chatId = validateChatId(body?.chatId);
  const noteText = String(body?.text || "").trim();
  if (!noteText || noteText.length > 2000) return jsonResponse(event, 400, { error: "A note of 1 to 2,000 characters is required." });
  if (!await getChat(owner.uid || owner.sub, chatId)) return jsonResponse(event, 404, { error: "Conversation was not found." });
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await saveNamedRecord(owner.uid || owner.sub, "NOTE", id, {
    chatId, text: noteText, authorSub: owner.sub || owner.uid || "",
    authorEmail: String(owner.email || "").slice(0, 254), createdAt
  }, { createOnly: true });
  return jsonResponse(event, 201, { success: true, note: { id, chatId, text: noteText, authorEmail: String(owner.email || ""), createdAt } });
}

async function deleteChatNote(event) {
  const owner = await authenticateOwner(event);
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse(event, 400, { error: "A note deletion request is required." });
  const noteId = String(body.noteId || "");
  if (!/^[0-9a-f-]{36}$/i.test(noteId)) return jsonResponse(event, 400, { error: "A valid note ID is required." });
  const note = await getNamedRecord(owner.uid || owner.sub, "NOTE", noteId);
  if (!note || note.chatId !== validateChatId(body.chatId)) return jsonResponse(event, 404, { error: "Note was not found." });
  await deleteNamedRecord(owner.uid || owner.sub, "NOTE", noteId);
  return jsonResponse(event, 200, { success: true });
}


async function getSubscriptionApi(event) {
  const owner = await authenticateOwner(event);
  if (!owner.subscriptionEnforced) {
    return jsonResponse(event, 200, { plans: Object.values(require("./subscriptionPolicy").PLAN_CATALOG), subscription: null, eligibility: { trialAvailable: false, trialUsed: false }, legacyWorkspace: true });
  }
  const overview = await getSubscriptionOverview(owner.uid || owner.sub);
  return jsonResponse(event, 200, overview);
}

async function startTrialApi(event) {
  const owner = await authenticateOwner(event);
  if (!owner.subscriptionEnforced) return jsonResponse(event, 409, { error: "The platform owner's legacy workspace is not eligible for a customer trial." });
  const body = parseBody(event);
  const planId = String(body?.planId || "").trim().toLowerCase();
  const subscription = await startTrial(owner.uid || owner.sub, planId, { email: owner.email });
  return jsonResponse(event, 201, { success: true, subscription });
}

async function completeWhatsAppSignupApi(event) {
  const owner = await authenticateOwner(event);
  if (!owner.subscriptionEnforced && !owner.isPlatformOwner) {
    throw Object.assign(new Error("Only the customer workspace owner can connect a WhatsApp Business account."), { statusCode: 403 });
  }
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw Object.assign(new Error("Meta signup details are required."), { statusCode: 400 });
  }
  const connection = await exchangeEmbeddedSignup({
    tenantId: owner.uid || owner.sub,
    code: body.code,
    phoneNumberId: body.phoneNumberId,
    wabaId: body.wabaId,
    businessId: body.businessId,
    registrationPin: body.registrationPin
  });
  return jsonResponse(event, 200, { connection: { ...connection, canManage: true } });
}

async function getWhatsAppConnectionApi(event) {
  const owner = await authenticateOwner(event);
  const connection = await getTenantWhatsAppConnection(owner.uid || owner.sub);
  return jsonResponse(event, 200, {
    ...connection,
    canManage: Boolean(owner.subscriptionEnforced || owner.isPlatformOwner)
  });
}

async function verifyRazorpayCheckoutApi(event) {
  const owner = await authenticateOwner(event);
  if (!owner.subscriptionEnforced) throw Object.assign(new Error("Paid subscriptions are not required for the legacy owner workspace."), { statusCode: 409 });
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw Object.assign(new Error("A Razorpay checkout verification request is required."), { statusCode: 400 });
  }
  const subscriptionId = String(body.subscriptionId || "");
  const paymentId = String(body.paymentId || "");
  const verified = await verifySubscriptionCheckout({
    subscriptionId,
    paymentId,
    signature: String(body.signature || "")
  });
  if (!verified) throw Object.assign(new Error("Razorpay payment signature could not be verified."), { statusCode: 401 });
  const subscription = await getNamedRecord(owner.uid || owner.sub, "SUBSCRIPTION", "current");
  if (!subscription || subscription.razorpaySubscriptionId !== subscriptionId) {
    throw Object.assign(new Error("This payment does not belong to your workspace."), { statusCode: 403 });
  }
  await verifyCheckoutWithRazorpay(subscriptionId, paymentId, subscription.planId);
  await saveNamedRecord(owner.uid || owner.sub, "PAYMENT", paymentId, {
    paymentId,
    subscriptionId,
    status: "verified_checkout",
    verifiedAt: new Date().toISOString()
  });
  return jsonResponse(event, 200, { verified: true });
}

async function cancelRazorpaySubscriptionApi(event) {
  const owner = await authenticateOwner(event);
  if (!owner.subscriptionEnforced) throw Object.assign(new Error("The legacy owner workspace has no paid subscription."), { statusCode: 409 });
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw Object.assign(new Error("A subscription cancellation request is required."), { statusCode: 400 });
  }
  const result = await cancelSubscription(owner.uid || owner.sub, body.cancelAtCycleEnd !== false);
  return jsonResponse(event, 200, { cancelled: true, result });
}

async function createRazorpaySubscriptionApi(event) {
  const owner = await authenticateOwner(event);
  if (!owner.subscriptionEnforced) {
    throw Object.assign(new Error("Paid subscriptions are not required for the legacy owner workspace."), { statusCode: 409 });
  }
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw Object.assign(new Error("A Razorpay subscription request is required."), { statusCode: 400 });
  }
  const result = await createSubscription(owner.uid || owner.sub, String(body.planId || "").toLowerCase(), String(body.interval || "monthly"));
  return jsonResponse(event, 200, result);
}

async function razorpayWebhookApi(event) {
  const signature = getHeader(event, "x-razorpay-signature");
  const rawBody = getRawBody(event);
  const eventId = getHeader(event, "x-razorpay-event-id");
  const processed = await processVerifiedWebhook(rawBody, signature, eventId);
  return jsonResponse(event, 200, { received: true, duplicate: processed.duplicate });
}

async function grantFreeAccessApi(event) {
  const owner = await authenticateOwner(event);
  if (!owner.isPlatformOwner) throw Object.assign(new Error("Only the platform owner can grant free access."), { statusCode: 403 });
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw Object.assign(new Error("A Free Pro access request is required."), { statusCode: 400 });
  }
  if (typeof body.lifetime !== "boolean" || (body.lifetime === false && !body.expiresAt)) {
    throw Object.assign(new Error("Choose lifetime access or provide an expiry date."), { statusCode: 400 });
  }
  const entitlement = await grantFreeAccess(owner, String(body.tenantId || ""), {
    planId: String(body.planId || ""),
    expiresAt: body.lifetime === true ? null : body.expiresAt,
    reason: String(body.reason || "")
  });
  return jsonResponse(event, 200, { entitlement });
}

async function revokeFreeAccessApi(event) {
  const owner = await authenticateOwner(event);
  if (!owner.isPlatformOwner) throw Object.assign(new Error("Only the platform owner can revoke free access."), { statusCode: 403 });
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw Object.assign(new Error("A Free Pro access request is required."), { statusCode: 400 });
  }
  await revokeFreeAccess(owner, String(body.tenantId || ""), String(body.reason || ""));
  return jsonResponse(event, 200, { success: true });
}

async function listAdminCustomersApi(event) {
  const owner = await authenticateOwner(event);
  if (!owner.isPlatformOwner) throw Object.assign(new Error("Only the platform owner can list customers."), { statusCode: 403 });
  const params = event.queryStringParameters || {};
  const page = await listCustomers(owner, {
    search: String(params.search || params.q || ""),
    cursor: decodePageCursor(params.cursor),
    limit: Number(params.limit || 100)
  });
  const enriched = await Promise.all(page.items.map(async (customer) => {
    const tenantId = customer.tenantId;
    if (!tenantId) return null;
    const [subscription, entitlement] = await Promise.all([
      getNamedRecord(tenantId, "SUBSCRIPTION", "current"),
      getNamedRecord(tenantId, "ENTITLEMENT", "current")
    ]);
    return { customer, subscription, entitlement };
  }));
  return jsonResponse(event, 200, {
    customers: enriched.filter(Boolean),
    nextCursor: encodePageCursor(page.lastEvaluatedKey)
  });
}

async function getConnectionStatus(event) {
  const owner = await authenticateOwner(event);
  const ownerId = owner.uid || owner.sub;
  const credentials = owner.subscriptionEnforced ? await getTenantWhatsAppCredentials(ownerId) : undefined;
  const whatsapp = await checkWhatsAppConnection(credentials);
  let database;
  try { await listChats(owner.uid || owner.sub, { limit: 1 }); database = { connected: true }; }
  catch (error) { console.error("DynamoDB diagnostics failed:", error); database = { connected: false, error: String(error.message || "DynamoDB access check failed.").slice(0, 200) }; }
  return jsonResponse(event, 200, { whatsapp, database, mediaStorage: { configured: Boolean(process.env.JOY_INBOX_MEDIA_BUCKET || "joy-inbox-business-media-2026"), provider: "Amazon S3" }, checkedAt: new Date().toISOString() });
}

async function getGreetingSettings(event) {
  const owner = await authenticateOwner(event);
  requireAdminRole(owner);
  const data = await getSetting(owner.uid || owner.sub, "greeting");
  return jsonResponse(event, 200, { enabled: Boolean(data?.enabled), text: String(data?.text || ""), trigger: "first_inbound" });
}

async function saveGreetingSettings(event) {
  const owner = await authenticateOwner(event);
  requireAdminRole(owner);
  const body = parseBody(event);
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.enabled !== "boolean" || typeof body.text !== "string") {
    return jsonResponse(event, 400, { error: "Greeting enabled state and text are required." });
  }
  const text = body.text.trim();
  if (text.length > 1024 || (body.enabled && !text)) return jsonResponse(event, 400, { error: "Enabled greetings require text of at most 1024 characters." });
  await saveSetting(owner.uid || owner.sub, "greeting", { enabled: body.enabled, text, trigger: "first_inbound" });
  return jsonResponse(event, 200, { success: true, enabled: body.enabled, text, trigger: "first_inbound" });
}

exports.handler = async (event) => {
  const method = getMethod(event);
  const path = getPath(event);

  if (method === "GET" && path.endsWith("/chats")) {
    try { return await getAwsChats(event); }
    catch (error) { console.error("Load AWS chats failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Conversations could not be loaded." }); }
  }

  if (method === "GET" && path.endsWith("/messages")) {
    try { return await getAwsMessages(event); }
    catch (error) { console.error("Load AWS messages failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Messages could not be loaded." }); }
  }

  if (method === "GET" && path.endsWith("/chat")) {
    try { return await getAwsChatById(event); }
    catch (error) { console.error("Load AWS conversation failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Conversation could not be loaded." }); }
  }

  if (method === "GET" && path.endsWith("/message")) {
    try { return await getAwsMessageById(event); }
    catch (error) { console.error("Load AWS message failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Message could not be loaded." }); }
  }

  if (path.endsWith("/contacts") && method === "GET") { try { return await getContacts(event); } catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Contacts could not be loaded." }); } }
  if (path.endsWith("/contacts") && method === "POST") { try { return await saveContactApi(event); } catch (error) { console.error("Save contact failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Contact could not be saved." }); } }
  if (path.endsWith("/contacts") && method === "DELETE") { try { return await deleteContactApi(event); } catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Contact could not be deleted." }); } }
  if (path.endsWith("/quick-replies") && method === "GET") { try { return await getQuickReplies(event); } catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Quick replies could not be loaded." }); } }
  if (path.endsWith("/quick-replies") && method === "POST") { try { return await saveQuickReplyApi(event); } catch (error) { console.error("Save quick reply failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Quick reply could not be saved." }); } }
  if (path.endsWith("/quick-replies") && method === "DELETE") { try { return await deleteQuickReplyApi(event); } catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Quick reply could not be deleted." }); } }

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





  if (path.endsWith("/team-members") && method === "GET") {
    try { return await getTeamMembers(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Team members could not be loaded." }); }
  }
  if (path.endsWith("/team-members") && method === "POST") {
    try { return await inviteTeamMember(event); }
    catch (error) { console.error("Invite team member failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Team member could not be invited." }); }
  }
  if (path.endsWith("/team-members") && method === "DELETE") {
    try { return await deactivateTeamMember(event); }
    catch (error) { console.error("Deactivate team member failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Team member could not be deactivated." }); }
  }

  if (method === "GET" && path.endsWith("/analytics")) {
    try { return await getWorkspaceAnalytics(event); }
    catch (error) { console.error("Load analytics failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Analytics could not be loaded." }); }
  }
  if (method === "GET" && path.endsWith("/workflows")) {
    try { return await getWorkflows(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Automation workflows could not be loaded." }); }
  }
  if (method === "POST" && path.endsWith("/workflows")) {
    try { return await saveWorkflow(event); }
    catch (error) { console.error("Save automation workflow failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Automation workflow could not be saved." }); }
  }
  if (method === "DELETE" && path.endsWith("/workflows")) {
    try { return await deleteWorkflow(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Automation workflow could not be deleted." }); }
  }

  if (method === "GET" && path.endsWith("/templates")) {
    try { return await getWhatsAppTemplates(event); }
    catch (error) { console.error("Load WhatsApp templates failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "WhatsApp templates could not be loaded." }); }
  }
  if (method === "POST" && path.endsWith("/send-template")) {
    try { return await sendTemplateMessage(event); }
    catch (error) { console.error("Send WhatsApp template failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : error.message || "Template could not be sent.", retryable: error.retryable ?? !error.definitive }); }
  }

  if (method === "GET" && path.endsWith("/chat-workspace")) {
    try { return await getChatWorkspace(event); }
    catch (error) { console.error("Load conversation workspace failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Conversation workspace could not be loaded." }); }
  }
  if (method === "POST" && path.endsWith("/chat-workspace")) {
    try { return await updateChatWorkspace(event); }
    catch (error) { console.error("Update conversation workspace failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Conversation workspace could not be updated." }); }
  }
  if (method === "GET" && path.endsWith("/notes")) {
    try { return await getChatWorkspace({ ...event, queryStringParameters: event.queryStringParameters || {} }); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Notes could not be loaded." }); }
  }
  if (method === "POST" && path.endsWith("/notes")) {
    try { return await createChatNote(event); }
    catch (error) { console.error("Create note failed:", error); return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Note could not be created." }); }
  }
  if (method === "DELETE" && path.endsWith("/notes")) {
    try { return await deleteChatNote(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Note could not be deleted." }); }
  }

  if (method === "GET" && path.endsWith("/subscription")) {
    try { return await getSubscriptionApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Subscription could not be loaded.", code: error.code || "SUBSCRIPTION_ERROR" }); }
  }

  if (method === "POST" && path.endsWith("/subscription/trial")) {
    try { return await startTrialApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Free trial could not be started.", code: error.code || "TRIAL_ERROR" }); }
  }

  if (method === "POST" && path.endsWith("/whatsapp/embedded-signup")) {
    try { return await completeWhatsAppSignupApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "WhatsApp connection could not be completed." }); }
  }
  if (method === "GET" && path.endsWith("/whatsapp/connection")) {
    try { return await getWhatsAppConnectionApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "WhatsApp connection could not be loaded." }); }
  }
  if (method === "POST" && path.endsWith("/subscription/razorpay")) {
    try { return await createRazorpaySubscriptionApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Razorpay subscription could not be created.", code: error.code || "RAZORPAY_ERROR" }); }
  }
  if (method === "POST" && path.endsWith("/subscription/razorpay/verify")) {
    try { return await verifyRazorpayCheckoutApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Razorpay checkout could not be verified." }); }
  }
  if (method === "POST" && path.endsWith("/subscription/razorpay/cancel")) {
    try { return await cancelRazorpaySubscriptionApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Razorpay subscription could not be cancelled." }); }
  }
  if (method === "POST" && path.endsWith("/razorpay/webhook")) {
    try { return await razorpayWebhookApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Razorpay webhook could not be processed." }); }
  }
  if (method === "POST" && path.endsWith("/admin/free-access/grant")) {
    try { return await grantFreeAccessApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Free access could not be granted." }); }
  }
  if (method === "POST" && path.endsWith("/admin/free-access/revoke")) {
    try { return await revokeFreeAccessApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Free access could not be revoked." }); }
  }
  if (method === "GET" && path.endsWith("/admin/customers")) {
    try { return await listAdminCustomersApi(event); }
    catch (error) { return jsonResponse(event, error.statusCode || 500, { error: error.statusCode ? error.message : "Customers could not be loaded." }); }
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
