
const crypto = require("crypto");
const { verifyMetaSignature, getRawBody } = require("./security");
const { normalizePhoneNumber, sendWhatsAppText } = require("./whatsapp");
const { downloadWhatsAppMedia } = require("./media");
const { OWNER_SUB, isLegacyOwnerWorkspace } = require("./owner");
const { getChat, findMessage, saveChat, saveMessage, saveMessageIfAbsent, getDeletedChat, updateMessageById, updateChatFields, getSetting, getNamedRecord, saveNamedRecord, listNamedRecords, claimSendRequest, updateSendRequest } = require("./awsRepository");
const { sendIncomingTextNotification } = require("./push");
const { getTenantByPhoneNumberId, getTenantWhatsAppCredentials } = require("./whatsappConnections");
const { reserveOutboundMessage } = require("./subscription");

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

async function saveIncomingMessage(tenantId, message, contactName) {
  const phone = normalizePhoneNumber(message.from);
  const messageId = message.id;
  if (!phone || !messageId) return false;

  const timestamp = message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date();
  if (Number.isNaN(timestamp.getTime())) return false;
  const existingMessage = await findMessage(tenantId, phone, messageId);
  if (existingMessage) return false;

  const deletion = await getDeletedChat(tenantId, phone);
  if (shouldSuppressInbound({ exists: Boolean(deletion), data: () => deletion || {} }, timestamp)) return false;

  const contextMessageId = typeof message.context?.id === "string" && /^[A-Za-z0-9._:-]{1,256}$/.test(message.context.id) ? message.context.id : "";
  const contextMessageData = contextMessageId ? await findMessage(tenantId, phone, contextMessageId) : null;
  const mediaMessage = message[message.type] || {};
  const text = message.type === "text"
    ? String(message.text?.body || "")
    : String(mediaMessage.caption || mediaMessage.title || (message.type === "location" && message.location ? String(message.location.latitude) + ", " + String(message.location.longitude) : String(message.type || "Unsupported") + " message"));
  const mediaId = mediaMessage.id || "";
  let media = null;
  let mediaError = "";
  if (mediaId) {
    try { media = await downloadWhatsAppMedia(mediaId, tenantId, phone, messageId, mediaMessage.filename); }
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
  const saved = await saveMessageIfAbsent(tenantId, phone, messageRecord);
  if (!saved.created) return false;

  const previousChat = await getChat(tenantId, phone);
  await saveChat(tenantId, phone, {
    customerPhone: phone, customerName: contactName || phone, lastMessage: text,
    lastMessageAt: timestamp.toISOString(), lastMessageDirection: "incoming",
    unreadCount: Number(previousChat?.unreadCount || 0) + 1,
    pinned: Boolean(previousChat?.pinned), archived: Boolean(previousChat?.archived)
  });

  try {
    const existingContact = await getNamedRecord(tenantId, "CONTACT", phone);
    await saveNamedRecord(tenantId, "CONTACT", phone, {
      phone: "+" + phone, phoneId: phone,
      name: existingContact?.name || contactName || "+" + phone,
      email: existingContact?.email || "", notes: existingContact?.notes || "",
      source: existingContact?.source || "whatsapp",
      createdAt: existingContact?.createdAt || timestamp.toISOString(),
      lastSeenAt: new Date().toISOString()
    });
  } catch (error) { console.error("WhatsApp contact sync failed:", error); }
  return true;
}

async function maybeSendGreeting(tenantId, phone, inboundMessage) {
  const settings = await getSetting(tenantId, "greeting");
  const greetingText = String(settings?.text || "").trim();
  if (!settings?.enabled || !greetingText || greetingText.length > 1024) return;

  const inboundTime = Number(inboundMessage.timestamp) ? new Date(Number(inboundMessage.timestamp) * 1000) : new Date();
  const isWithinServiceWindow = inboundTime.getTime() <= Date.now() + 5 * 60 * 1000 && Date.now() - inboundTime.getTime() < 24 * 60 * 60 * 1000;
  const chat = await getChat(tenantId, phone);
  if (!chat || chat.greetingAttemptedFor) return;
  const claimed = { greetingAttemptedFor: inboundMessage.id, greetingStatus: isWithinServiceWindow ? "sending" : "outside_service_window", greetingAttemptedAt: new Date().toISOString(), greetingLastError: isWithinServiceWindow ? null : "Greeting was not sent: the inbound message is outside the 24-hour service window." };
  await saveChat(tenantId, phone, claimed);
  if (!isWithinServiceWindow) return;

  let quotaReservation = null;
  let sendAttempted = false;
  try {
    quotaReservation = await reserveAutomationOutboundMessage(tenantId);
    const credentials = await getAutomationCredentials(tenantId);
    sendAttempted = true;
    const result = await sendWhatsAppText(phone, greetingText, null, credentials);
    const timestamp = new Date();
    await saveMessage(tenantId, phone, { messageId: result.messageId, chatId: phone, direction: "outgoing", type: "text", text: greetingText, timestamp, status: "sent", source: "greeting", sender: "owner" });
    await saveChat(tenantId, phone, { greetingStatus: "sent", greetingSentAt: timestamp.toISOString(), greetingLastError: null, lastMessage: greetingText, lastMessageAt: timestamp.toISOString(), lastMessageDirection: "outgoing" });
  } catch (error) {
    if (quotaReservation && (!sendAttempted || error?.definitive)) {
      await quotaReservation.release().catch((releaseError) => console.error("Greeting quota refund failed:", releaseError));
    }
    const message = String(error?.message || "Greeting could not be sent.").slice(0, 300);
    console.error("Greeting send failed:", message);
    await saveChat(tenantId, phone, { greetingStatus: "failed", greetingLastError: message, greetingFailedAt: new Date().toISOString() });
  }
}

async function reserveAutomationOutboundMessage(tenantId) {
  return isLegacyOwnerWorkspace(tenantId) ? null : reserveOutboundMessage(tenantId);
}

async function getAutomationCredentials(tenantId) {
  return isLegacyOwnerWorkspace(tenantId) ? undefined : getTenantWhatsAppCredentials(tenantId);
}


function workflowMessageId(workflowId, inboundMessageId) {
  const hex = crypto.createHash("sha256").update(workflowId + ":" + inboundMessageId).digest("hex").slice(0, 32).split("");
  hex[12] = "4";
  hex[16] = (parseInt(hex[16], 16) & 3 | 8).toString(16);
  const value = hex.join("");
  return value.slice(0, 8) + "-" + value.slice(8, 12) + "-" + value.slice(12, 16) + "-" + value.slice(16, 20) + "-" + value.slice(20);
}

async function runIncomingAutomations(tenantId, phone, inboundMessage) {
  const page = await listNamedRecords(tenantId, "WORKFLOW", { limit: 100, ascending: false });
  const messageText = inboundMessage.type === "text" ? String(inboundMessage.text?.body || "") : "";
  for (const workflow of page.items) {
    if (workflow.enabled !== true || workflow.trigger !== "incoming_message") continue;
    const keyword = String(workflow.keyword || "").trim().toLowerCase();
    if (keyword && !messageText.toLowerCase().includes(keyword)) continue;
    const action = workflow.action || {};
    if (action.type === "set_status" && ["open", "pending", "resolved"].includes(action.status)) {
      await updateChatFields(tenantId, phone, { status: action.status, updatedAt: new Date().toISOString() });
      continue;
    }
    if (action.type === "add_tag" && typeof action.tag === "string" && action.tag.trim()) {
      const chat = await getChat(tenantId, phone);
      if (!chat) continue;
      const tags = Array.isArray(chat.tags) ? chat.tags : [];
      const tag = action.tag.trim().toLowerCase();
      if (!tags.includes(tag) && tags.length < 10) await updateChatFields(tenantId, phone, { tags: [...tags, tag], updatedAt: new Date().toISOString() });
      continue;
    }
    if (action.type === "send_text" && typeof action.text === "string" && action.text.trim()) {
      const inboundTime = Number(inboundMessage.timestamp) ? new Date(Number(inboundMessage.timestamp) * 1000) : new Date();
      if (Number.isNaN(inboundTime.getTime()) || Date.now() - inboundTime.getTime() >= 24 * 60 * 60 * 1000 || inboundTime.getTime() > Date.now() + 5 * 60 * 1000) continue;
      const clientMessageId = workflowMessageId(String(workflow.id || workflow.SK || "workflow"), String(inboundMessage.id || ""));
      const payloadHash = crypto.createHash("sha256").update(JSON.stringify({ phone, text: action.text.trim(), workflowId: workflow.id || workflow.SK, inboundMessageId: inboundMessage.id })).digest("hex");
      const claim = await claimSendRequest(tenantId, phone, clientMessageId, payloadHash);
      if (claim.state !== "claimed") continue;
      let quotaReservation = null;
      let sendAttempted = false;
      try {
        quotaReservation = await reserveAutomationOutboundMessage(tenantId);
        const credentials = await getAutomationCredentials(tenantId);
        sendAttempted = true;
        const result = await sendWhatsAppText(phone, action.text.trim(), null, credentials);
        const timestamp = new Date();
        await saveMessage(tenantId, phone, {
          messageId: result.messageId, clientMessageId, direction: "outgoing", type: "text",
          text: action.text.trim(), timestamp, status: "sent", source: "automation", sender: "owner"
        });
        await saveChat(tenantId, phone, {
          customerPhone: phone, lastMessage: action.text.trim(), lastMessageAt: timestamp.toISOString(),
          lastMessageDirection: "outgoing"
        });
        await updateSendRequest(tenantId, phone, clientMessageId, { status: "completed", messageId: result.messageId });
      } catch (error) {
        if (quotaReservation && (!sendAttempted || error?.definitive)) {
          await quotaReservation.release().catch((releaseError) => console.error("Automation quota refund failed:", releaseError));
        }
        if (!sendAttempted || error?.definitive) {
          await updateSendRequest(tenantId, phone, clientMessageId, { status: "failed", error: String(error.message || "Automation send failed.").slice(0, 300) });
        }
        console.error("Automation send failed:", error);
      }
    }
  }
}

async function updateMessageStatus(tenantId, status) {
  const messageId = status.id;
  const recipient = normalizePhoneNumber(status.recipient_id);
  const nextStatus = status.status;
  if (!messageId || !recipient || !["sent", "delivered", "read", "failed"].includes(nextStatus)) return;
  const current = await findMessage(tenantId, recipient, messageId);
  if (!current) return;
  const rank = { failed: 0, sending: 0, sent: 1, delivered: 2, read: 3 };
  if (rank[nextStatus] <= (rank[current.status] ?? -1)) return;
  await updateMessageById(tenantId, recipient, messageId, { status: nextStatus, statusUpdatedAt: new Date().toISOString() });
}

function resolveWebhookTenantId(phoneNumberId, mappedTenantId) {
  if (mappedTenantId !== null && mappedTenantId !== undefined) {
    return typeof mappedTenantId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(mappedTenantId)
      ? mappedTenantId
      : null;
  }
  if (process.env.PHONE_NUMBER_ID && phoneNumberId === process.env.PHONE_NUMBER_ID) {
    return process.env.COGNITO_OWNER_SUB || OWNER_SUB;
  }
  return null;
}

async function processWebhookPayload(payload) {
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const phoneNumberId = String(value.metadata?.phone_number_id || "");
      const tenantId = resolveWebhookTenantId(
        phoneNumberId,
        await getTenantByPhoneNumberId(phoneNumberId)
      );
      if (!tenantId) continue;

      const contacts = value.contacts || [];
      const messages = value.messages || [];

      for (const message of messages) {
        const contact = contacts.find(
          (item) => item.wa_id === message.from
        );

        const contactName =
          contact?.profile?.name || message.from;

        const created = await saveIncomingMessage(tenantId, message, contactName);
        try {
          await runIncomingAutomations(tenantId, normalizePhoneNumber(message.from), message);
        } catch (automationError) {
          console.error("Incoming automation processing failed:", automationError);
        }
        if (created) {
          if (message.type === "text") {
            try {
              await sendIncomingTextNotification(
                tenantId,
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
            tenantId,
            normalizePhoneNumber(message.from),
            message
          );
        }
      }

      for (const status of value.statuses || []) {
        await updateMessageStatus(tenantId, status);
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
  receiveWebhook,
  resolveWebhookTenantId,
  runIncomingAutomations,
  reserveAutomationOutboundMessage
};
