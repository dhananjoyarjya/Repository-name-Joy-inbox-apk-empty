const {
  saveIncomingMessage: persistIncomingMessage,
  getMessage,
  updateMessageStatus: persistMessageStatus,
  upsertContact,
  getGreetingSettings,
  claimGreeting,
  updateGreeting,
  putMessage,
  updateChat,
  upsertChatIndex
} = require("./dynamodb");
const { verifyMetaSignature, getRawBody } = require("./security");
const { normalizePhoneNumber, sendWhatsAppText } = require("./whatsapp");
const { downloadWhatsAppMedia } = require("./media");
const { OWNER_UID } = require("./owner");
const { sendIncomingTextNotification } = require("./push");
const { getWhatsAppNumber } = require("./whatsapp-registry");
const { getWhatsAppCredentials } = require("./secrets");
const { getDocumentClient, getTableName } = require("./dynamodb");
const { createWorkspaceChatStore } = require("./workspace-chat-store");
const workspaceChatStore = createWorkspaceChatStore({ client: getDocumentClient(), tableName: getTableName() });

function getVerifyToken() {
  return process.env.WHATSAPP_VERIFY_TOKEN || process.env.VERIFY_TOKEN;
}

function getQueryParameters(event) {
  if (event.queryStringParameters) return event.queryStringParameters;
  return Object.fromEntries(new URLSearchParams(event.rawQueryString || "").entries());
}

async function verifyWebhook(event) {
  const params = getQueryParameters(event);
  const verifyToken = getVerifyToken();
  if (!verifyToken) return { statusCode: 500, body: "Webhook verify token is not configured." };
  if (params["hub.mode"] === "subscribe" && params["hub.verify_token"] === verifyToken) {
    return { statusCode: 200, body: params["hub.challenge"] || "" };
  }
  return { statusCode: 403, body: "Webhook verification failed." };
}

async function saveIncomingMessage(message, contactName) {
  const phone = normalizePhoneNumber(message.from);
  const messageId = message.id;
  if (!phone || !messageId) return false;

  const parsedTimestamp = message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date();
  const timestamp = Number.isNaN(parsedTimestamp.getTime()) ? new Date() : parsedTimestamp;
  const contextMessageId = typeof message.context?.id === "string" &&
    /^[A-Za-z0-9._:-]{1,256}$/.test(message.context.id) ? message.context.id : "";
  const contextMessageData = contextMessageId ? await getMessage(phone, contextMessageId) : null;

  const mediaMessage = message[message.type] || {};
  const text = message.type === "text"
    ? String(message.text?.body || "")
    : String(mediaMessage.caption || mediaMessage.title ||
      (message.type === "location" && message.location
        ? `${message.location.latitude}, ${message.location.longitude}`
        : `${message.type || "Unsupported"} message`));

  const mediaId = mediaMessage.id || "";
  let media = null;
  let mediaError = "";
  if (mediaId) {
    try {
      media = await downloadWhatsAppMedia(mediaId, phone, messageId, mediaMessage.filename);
    } catch (error) {
      mediaError = error instanceof Error ? error.message : "Media could not be retrieved.";
      console.error("Incoming media retrieval failed:", mediaError);
    }
  }

  const item = {
    messageId,
    direction: "incoming",
    type: String(message.type || "unknown"),
    text,
    timestamp,
    status: "received",
    source: "whatsapp",
    sender: phone,
    mediaId: media?.mediaId || mediaId || null,
    mediaStoragePath: media?.storagePath || null,
    mediaMimeType: media?.mimeType || mediaMessage.mime_type || null,
    mediaSize: media?.size || Number(mediaMessage.file_size) || null,
    mediaFilename: String(mediaMessage.filename || "").slice(0, 180) || null,
    mediaSha256: media?.sha256 || null,
    mediaDownloadError: mediaError || null,
    ...(contextMessageId ? {
      replyToMessageId: contextMessageData?.messageId || contextMessageId,
      replyToMessageText: String(contextMessageData?.text || ""),
      replyToMessageSender: contextMessageData?.direction === "outgoing"
        ? "You" : String(contextMessageData?.sender || contactName || phone),
      replyToMessageType: String(contextMessageData?.type || "unknown")
    } : {})
  };

  const created = await persistIncomingMessage(phone, item, {
    customerName: contactName || phone,
    lastMessage: text
  });
  if (!created) return false;

  try {
    await upsertChatIndex(OWNER_UID, phone, {
      customerPhone: phone,
      customerName: contactName || phone,
      lastMessage: text,
      lastMessageAt: timestamp.toISOString(),
      lastMessageDirection: "incoming",
      unreadCount: 1
    });
  } catch (error) {
    console.error("WhatsApp chat index sync failed:", error);
    throw error;
  }

  try {
    await upsertContact(OWNER_UID, phone, contactName);
  } catch (error) {
    console.error("WhatsApp contact sync failed:", error);
  }
  return true;
}

async function saveIncomingWorkspaceMessage(message, contactName, workspaceId, credentials) {
  const phone = normalizePhoneNumber(message.from);
  const messageId = message.id;
  if (!phone || !messageId) return false;
  const parsedTimestamp = message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date();
  const timestamp = Number.isNaN(parsedTimestamp.getTime()) ? new Date() : parsedTimestamp;
  const contextMessageId = typeof message.context?.id === "string" &&
    /^[A-Za-z0-9._:-]{1,256}$/.test(message.context.id) ? message.context.id : "";
  const contextMessage = contextMessageId
    ? await workspaceChatStore.getMessage(workspaceId, phone, contextMessageId) : null;
  const mediaMessage = message[message.type] || {};
  const text = message.type === "text" ? String(message.text?.body || "") :
    String(mediaMessage.caption || mediaMessage.title ||
      (message.type === "location" && message.location
        ? `${message.location.latitude}, ${message.location.longitude}`
        : `${message.type || "Unsupported"} message`));
  let media = null;
  let mediaError = "";
  if (mediaMessage.id) {
    try {
      media = await downloadWhatsAppMedia(
        mediaMessage.id, phone, messageId, mediaMessage.filename,
        { accessToken: credentials.accessToken, workspaceId }
      );
    } catch (error) {
      mediaError = error instanceof Error ? error.message : "Incoming media could not be retrieved.";
      console.error("Workspace media retrieval failed:", mediaError);
    }
  }
  const item = {
    messageId, direction: "incoming", type: String(message.type || "unknown"), text,
    timestamp, status: "received", source: "whatsapp", sender: phone,
    mediaId: media?.mediaId || mediaMessage.id || null,
    mediaStoragePath: media?.storagePath || null,
    mediaMimeType: media?.mimeType || mediaMessage.mime_type || null,
    mediaSize: media?.size || Number(mediaMessage.file_size) || null,
    mediaSha256: media?.sha256 || null,
    mediaDownloadError: mediaError || null,
    mediaFilename: String(mediaMessage.filename || "").slice(0, 180) || null,
    ...(contextMessageId ? {
      replyToMessageId: contextMessage?.messageId || contextMessageId,
      replyToMessageText: String(contextMessage?.text || ""),
      replyToMessageSender: contextMessage?.direction === "outgoing" ? "You" : String(contextMessage?.sender || contactName || phone),
      replyToMessageType: String(contextMessage?.type || "unknown")
    } : {})
  };
  return workspaceChatStore.saveIncomingMessage(workspaceId, phone, item, {
    customerPhone: phone, customerName: contactName || phone, lastMessage: text
  });
}

async function maybeSendGreeting(phone, inboundMessage) {
  const settings = await getGreetingSettings(OWNER_UID);
  const greetingText = String(settings.text || "").trim();
  if (!settings.enabled || !greetingText || greetingText.length > 1024) return;

  const inboundTime = Number(inboundMessage.timestamp)
    ? new Date(Number(inboundMessage.timestamp) * 1000) : new Date();
  const withinWindow = inboundTime.getTime() <= Date.now() + 5 * 60 * 1000 &&
    Date.now() - inboundTime.getTime() < 24 * 60 * 60 * 1000;
  const claimed = await claimGreeting(
    phone,
    inboundMessage.id,
    withinWindow ? "sending" : "outside_service_window"
  );
  if (!claimed || !withinWindow) return;

  try {
    const result = await sendWhatsAppText(phone, greetingText);
    const timestamp = new Date();
    await putMessage(phone, {
      messageId: result.messageId,
      direction: "outgoing",
      type: "text",
      text: greetingText,
      timestamp,
      status: "sent",
      source: "greeting",
      sender: "owner"
    }, { createOnly: true });
    await updateGreeting(phone, inboundMessage.id, {
      greetingStatus: "sent",
      greetingSentAt: timestamp,
      greetingLastError: null,
      lastMessage: greetingText,
      lastMessageAt: timestamp,
      lastMessageDirection: "outgoing"
    });
  } catch (error) {
    const message = String(error?.message || "Greeting could not be sent.").slice(0, 300);
    console.error("Greeting send failed:", message);
    await updateGreeting(phone, inboundMessage.id, {
      greetingStatus: "failed",
      greetingLastError: message,
      greetingFailedAt: new Date().toISOString()
    }).catch((updateError) => console.error("Greeting failure state update failed:", updateError));
  }
}

async function updateMessageStatus(status) {
  const messageId = status.id;
  const recipient = normalizePhoneNumber(status.recipient_id);
  const nextStatus = status.status;
  if (!messageId || !recipient ||
      !["sent", "delivered", "read", "failed"].includes(nextStatus)) return;
  await persistMessageStatus(recipient, messageId, nextStatus);
}

async function processWebhookPayload(payload) {
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const contacts = value.contacts || [];
      const phoneNumberId = value.metadata?.phone_number_id;
      let tenantNumber = null;
      if (phoneNumberId) {
        tenantNumber = await getWhatsAppNumber(phoneNumberId);
        if (!tenantNumber) {
          throw new Error("Webhook phone number is not registered to an active Joy Inbox workspace.");
        }
      }
      for (const message of value.messages || []) {
        const contact = contacts.find((item) => item.wa_id === message.from);
        const contactName = contact?.profile?.name || message.from;
        if (tenantNumber) {
          // Resolve registered workspace credentials; tenant media uses its workspace S3 prefix.
          const credentials = await getWhatsAppCredentials(tenantNumber);
          await saveIncomingWorkspaceMessage(message, contactName, tenantNumber.workspaceId, credentials);
          continue;
        }
        const created = await saveIncomingMessage(message, contactName);
        if (!created) continue;
        if (message.type === "text") {
          try {
            await sendIncomingTextNotification(
              normalizePhoneNumber(message.from), contactName, message.text?.body, message.id
            );
          } catch (error) {
            console.error("Incoming message notification failed:", error);
          }
        }
        await maybeSendGreeting(normalizePhoneNumber(message.from), message);
      }
      for (const status of value.statuses || []) {
        const recipient = normalizePhoneNumber(status.recipient_id);
        if (tenantNumber && recipient && status.id) {
          await workspaceChatStore.updateMessageStatus(tenantNumber.workspaceId, recipient, status.id, status.status);
        } else {
          await updateMessageStatus(status);
        }
      }
    }
  }
}

async function receiveWebhook(event) {
  try {
    if (!verifyMetaSignature(event)) return { statusCode: 401, body: "Invalid webhook signature." };
  } catch (error) {
    console.error("Webhook signature verification failed:", error);
    return { statusCode: 500, body: "Webhook signature verification failed." };
  }

  let payload;
  try {
    payload = JSON.parse(getRawBody(event).toString("utf8"));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Invalid webhook payload.");
    }
  } catch (error) {
    console.error("Webhook payload parsing failed:", error);
    return { statusCode: 400, body: "Invalid JSON payload." };
  }

  try {
    await processWebhookPayload(payload);
    return { statusCode: 200, body: "EVENT_RECEIVED" };
  } catch (error) {
    console.error("Webhook processing failed:", error);
    return { statusCode: 500, body: "Webhook processing failed." };
  }
}

module.exports = { verifyWebhook, receiveWebhook };
