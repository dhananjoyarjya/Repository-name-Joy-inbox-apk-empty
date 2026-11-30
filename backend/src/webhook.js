
const { getDb } = require("./firebase");
const { verifyMetaSignature, getRawBody } = require("./security");
const { normalizePhoneNumber, sendWhatsAppText } = require("./whatsapp");
const { downloadWhatsAppMedia } = require("./media");
const { OWNER_UID } = require("./owner");
const { getChat, findMessage, saveChat, saveMessageIfAbsent, getDeletedChat, updateMessageById } = require("./awsRepository");
const { sendIncomingTextNotification } = require("./push");

function getVerifyToken() {
  return (
    process.env.WHATSAPP_VERIFY_TOKEN ||
    process.env.VERIFY_TOKEN
  );
}

function getQueryParameters(event) {
  if (event.queryStringParameters) {
    return event.queryStringParameters;
  }

  const params = new URLSearchParams(
    event.rawQueryString || ""
  );

  return Object.fromEntries(params.entries());
}

function shouldSuppressInbound(deletionSnapshot, timestamp) {
  if (!deletionSnapshot.exists) return false;
  const deletion = deletionSnapshot.data() || {};
  if (deletion.deleting === true) return true;

  const deletedAtValue = deletion.deletedAt;
  if (!deletedAtValue) return false;
  const deletedAt = deletedAtValue?.toDate
    ? deletedAtValue.toDate()
    : deletedAtValue instanceof Date
      ? deletedAtValue
      : new Date(deletedAtValue);
  return !Number.isNaN(deletedAt.getTime()) && timestamp.getTime() <= deletedAt.getTime();
}

async function verifyWebhook(event) {
  const params = getQueryParameters(event);

  const mode = params["hub.mode"];
  const token = params["hub.verify_token"];
  const challenge = params["hub.challenge"];

  const verifyToken = getVerifyToken();

  if (!verifyToken) {
    return {
      statusCode: 500,
      body: "Webhook verify token is not configured."
    };
  }

  if (mode === "subscribe" && token === verifyToken) {
    return {
      statusCode: 200,
      body: challenge || ""
    };
  }

  return {
    statusCode: 403,
    body: "Webhook verification failed."
  };
}

async function saveIncomingMessage(message, contactName) {
  const phone = normalizePhoneNumber(message.from);
  const messageId = message.id;
  if (!phone || !messageId) return false;

  const timestamp = message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date();
  if (Number.isNaN(timestamp.getTime())) return false;
  const existingMessage = await findMessage(OWNER_UID, phone, messageId);
  if (existingMessage) return false;

  const deletion = await getDeletedChat(OWNER_UID, phone);
  if (shouldSuppressInbound({ exists: Boolean(deletion), data: () => deletion || {} }, timestamp)) return false;

  const contextMessageId = typeof message.context?.id === "string" && /^[A-Za-z0-9._:-]{1,256}$/.test(message.context.id) ? message.context.id : "";
  const contextMessageData = contextMessageId ? await findMessage(OWNER_UID, phone, contextMessageId) : null;
  const mediaMessage = message[message.type] || {};
  const text = message.type === "text"
    ? String(message.text?.body || "")
    : String(mediaMessage.caption || mediaMessage.title || (message.type === "location" && message.location ? String(message.location.latitude) + ", " + String(message.location.longitude) : String(message.type || "Unsupported") + " message"));
  const mediaId = mediaMessage.id || "";
  let media = null;
  let mediaError = "";
  if (mediaId) {
    try { media = await downloadWhatsAppMedia(mediaId, phone, messageId, mediaMessage.filename); }
    catch (error) { mediaError = error instanceof Error ? error.message : "Media could not be retrieved."; console.error("Incoming media retrieval failed:", mediaError); }
  }

  const messageRecord = {
    messageId, chatId: phone, direction: "incoming", type: String(message.type || "unknown"), text, timestamp,
    status: "received", source: "whatsapp", sender: phone,
    mediaId: media?.mediaId || mediaId || null, mediaStoragePath: media?.storagePath || null,
    mediaMimeType: media?.mimeType || mediaMessage.mime_type || null, mediaSize: media?.size || Number(mediaMessage.file_size) || null,
    mediaFilename: String(mediaMessage.filename || "").slice(0, 180) || null, mediaSha256: media?.sha256 || null, mediaDownloadError: mediaError || null,
    ...(contextMessageId ? {
      replyToMessageId: contextMessageData?.messageId || contextMessageId,
      replyToMessageText: String(contextMessageData?.text || ""),
      replyToMessageSender: contextMessageData?.direction === "outgoing" ? "You" : String(contextMessageData?.sender || contactName || phone),
      replyToMessageType: String(contextMessageData?.type || "unknown")
    } : {})
  };
  const saved = await saveMessageIfAbsent(OWNER_UID, phone, messageRecord);
  if (!saved.created) return false;

  const previousChat = await getChat(OWNER_UID, phone);
  await saveChat(OWNER_UID, phone, {
    customerPhone: phone, customerName: contactName || phone, lastMessage: text,
    lastMessageAt: timestamp.toISOString(), lastMessageDirection: "incoming",
    unreadCount: Number(previousChat?.unreadCount || 0) + 1,
    pinned: Boolean(previousChat?.pinned), archived: Boolean(previousChat?.archived)
  });

  try {
    const contactRef = getDb().collection("users").doc(OWNER_UID).collection("contacts").doc(phone);
    await getDb().runTransaction(async (transaction) => {
      const contactSnapshot = await transaction.get(contactRef);
      const contact = { phone: "+" + phone, phoneId: phone, source: contactSnapshot.exists ? contactSnapshot.data().source || "whatsapp" : "whatsapp", lastSeenAt: new Date(), updatedAt: new Date() };
      if (!contactSnapshot.exists) { contact.name = contactName || "+" + phone; contact.email = ""; contact.notes = ""; contact.createdAt = new Date(); }
      transaction.set(contactRef, contact, { merge: true });
    });
  } catch (error) { console.error("WhatsApp contact sync failed:", error); }
  return true;
}

async function maybeSendGreeting(phone, inboundMessage) {
  const db = getDb();
  const settingsSnapshot = await db
    .collection("users")
    .doc(OWNER_UID)
    .collection("settings")
    .doc("greeting")
    .get();
  const settings = settingsSnapshot.exists ? settingsSnapshot.data() : {};
  const greetingText = String(settings.text || "").trim();
  if (!settings.enabled || !greetingText || greetingText.length > 1024) return;

  const chatRef = db.collection("chats").doc(phone);
  const inboundTime = Number(inboundMessage.timestamp)
    ? new Date(Number(inboundMessage.timestamp) * 1000)
    : new Date();
  const isWithinServiceWindow =
    inboundTime.getTime() <= Date.now() + 5 * 60 * 1000 &&
    Date.now() - inboundTime.getTime() < 24 * 60 * 60 * 1000;

  const claimed = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(chatRef);
    if (!snapshot.exists || snapshot.data().greetingAttemptedFor) return false;
    const deletionSnapshot = await transaction.get(db.collection("deletedChats").doc(phone));
    if (shouldSuppressInbound(deletionSnapshot, inboundTime)) return false;

    transaction.set(chatRef, {
      greetingAttemptedFor: inboundMessage.id,
      greetingStatus: isWithinServiceWindow ? "sending" : "outside_service_window",
      greetingAttemptedAt: new Date(),
      greetingLastError: isWithinServiceWindow
        ? null
        : "Greeting was not sent: the inbound message is outside the 24-hour service window."
    }, { merge: true });
    return true;
  });
  if (!claimed || !isWithinServiceWindow) return;

  try {
    const result = await sendWhatsAppText(phone, greetingText);
    const timestamp = new Date();
    await db.runTransaction(async (transaction) => {
      const currentChat = await transaction.get(chatRef);
      if (currentChat.data()?.greetingAttemptedFor !== inboundMessage.id) return;
      const messageRef = chatRef.collection("messages").doc(result.messageId);
      transaction.set(messageRef, {
        messageId: result.messageId,
        chatId: phone,
        direction: "outgoing",
        type: "text",
        text: greetingText,
        timestamp,
        status: "sent",
        source: "greeting",
        sender: "owner"
      });
      transaction.set(chatRef, {
        greetingStatus: "sent",
        greetingSentAt: timestamp,
        greetingLastError: null,
        lastMessage: greetingText,
        lastMessageAt: timestamp,
        lastMessageDirection: "outgoing",
        updatedAt: timestamp
      }, { merge: true });
    });
  } catch (error) {
    const message = String(error?.message || "Greeting could not be sent.").slice(0, 300);
    console.error("Greeting send failed:", message);
    await chatRef.set({
      greetingStatus: "failed",
      greetingLastError: message,
      greetingFailedAt: new Date()
    }, { merge: true });
  }
}

async function updateMessageStatus(status) {
  const messageId = status.id;
  const recipient = normalizePhoneNumber(status.recipient_id);
  const nextStatus = status.status;
  if (!messageId || !recipient || !["sent", "delivered", "read", "failed"].includes(nextStatus)) return;
  const current = await findMessage(OWNER_UID, recipient, messageId);
  if (!current) return;
  const rank = { failed: 0, sending: 0, sent: 1, delivered: 2, read: 3 };
  if (rank[nextStatus] <= (rank[current.status] ?? -1)) return;
  await updateMessageById(OWNER_UID, recipient, messageId, { status: nextStatus, statusUpdatedAt: new Date().toISOString() });
}

async function processWebhookPayload(payload) {
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};

      const contacts = value.contacts || [];
      const messages = value.messages || [];

      for (const message of messages) {
        const contact = contacts.find(
          (item) => item.wa_id === message.from
        );

        const contactName =
          contact?.profile?.name || message.from;

        const created = await saveIncomingMessage(message, contactName);
        if (created) {
          if (message.type === "text") {
            try {
              await sendIncomingTextNotification(
                normalizePhoneNumber(message.from),
                contactName,
                message.text?.body,
                message.id
              );
            } catch (error) {
              console.error("Incoming message push notification failed:", error);
            }
          }

          await maybeSendGreeting(
            normalizePhoneNumber(message.from),
            message
          );
        }
      }

      for (const status of value.statuses || []) {
        await updateMessageStatus(status);
      }
    }
  }
}

async function receiveWebhook(event) {
  // Handle signature verification errors safely.
  try {
    if (!verifyMetaSignature(event)) {
      return {
        statusCode: 401,
        body: "Invalid webhook signature."
      };
    }
  } catch (error) {
    console.error(
      "Webhook signature verification failed:",
      error
    );

    return {
      statusCode: 500,
      body: "Webhook signature verification failed."
    };
  }

  let payload;

  try {
    const rawBody = getRawBody(event).toString("utf8");

    payload = JSON.parse(rawBody);

    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload)
    ) {
      throw new Error("Invalid webhook payload.");
    }
  } catch (error) {
    console.error("Webhook payload parsing failed:", error);

    return {
      statusCode: 400,
      body: "Invalid JSON payload."
    };
  }

  try {
    await processWebhookPayload(payload);

    return {
      statusCode: 200,
      body: "EVENT_RECEIVED"
    };
  } catch (error) {
    console.error("Webhook processing failed:", error);

    return {
      statusCode: 500,
      body: "Webhook processing failed."
    };
  }
}

module.exports = {
  verifyWebhook,
  receiveWebhook
};
