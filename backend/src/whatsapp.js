const GRAPH_API_VERSION = process.env.GRAPH_API_VERSION || "v26.0";

function normalizePhoneNumber(value) {
  return String(value || "").replace(/\D/g, "");
}

function logWhatsAppLatency(startedAt, type, outcome) {
  console.info(JSON.stringify({
    metric: "whatsapp_api_ms",
    durationMs: Math.max(0, Date.now() - startedAt),
    type,
    outcome
  }));
}

function definitiveError(message) {
  const error = new Error(message);
  error.definitive = true;
  error.retryable = false;
  return error;
}

async function readSendResponse(response, startedAt, type, fallbackMessage) {
  let result;
  try {
    result = await response.json();
  } catch (error) {
    logWhatsAppLatency(startedAt, type, "invalid_response");
    throw error;
  }
  logWhatsAppLatency(startedAt, type, response.ok ? "accepted" : "rejected");
  if (!response.ok) {
    const error = new Error(
      result?.error?.message || fallbackMessage
    );
    error.statusCode = 502;
    error.definitive = true;
    error.retryable = false;
    throw error;
  }
  return result;
}

async function sendWhatsAppText(to, text, contextMessageId, credentials) {
  const accessToken = credentials?.accessToken || process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = credentials?.phoneNumberId || process.env.PHONE_NUMBER_ID;

  if (!accessToken || !phoneNumberId) {
    throw definitiveError("WhatsApp API credentials are missing.");
  }

  const recipient = normalizePhoneNumber(to);

  if (!recipient) {
    throw definitiveError("A valid recipient phone number is required.");
  }

  if (!text || !String(text).trim()) {
    throw definitiveError("Message text cannot be empty.");
  }

  const startedAt = Date.now();
  let response;
  try {
    response = await fetch(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient,
          type: "text",
          ...(contextMessageId ? { context: { message_id: contextMessageId } } : {}),
          text: {
            preview_url: false,
            body: String(text).trim()
          }
        })
      }
    );
  } catch (error) {
    logWhatsAppLatency(startedAt, "text", "network_error");
    throw error;
  }
  const result = await readSendResponse(
    response,
    startedAt,
    "text",
    "WhatsApp message could not be sent."
  );

  const messageId = result?.messages?.[0]?.id;

  if (!messageId) {
    const error = new Error("WhatsApp did not return a message ID.");
    error.retryable = true;
    throw error;
  }

  return {
    messageId,
    response: result
  };
}

async function sendWhatsAppMedia(to, type, mediaId, caption, filename, contextMessageId, credentials) {
  const accessToken = credentials?.accessToken || process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = credentials?.phoneNumberId || process.env.PHONE_NUMBER_ID;
  const recipient = normalizePhoneNumber(to);

  if (!accessToken || !phoneNumberId) {
    throw definitiveError("WhatsApp API credentials are missing.");
  }
  if (!recipient || !mediaId) {
    throw definitiveError("A valid recipient and uploaded media ID are required.");
  }
  if (!["image", "video", "audio", "document"].includes(type)) {
    throw definitiveError("Unsupported WhatsApp media message type.");
  }

  const attachment = { id: mediaId };
  if (type !== "audio" && caption) attachment.caption = String(caption).slice(0, 1024);
  if (type === "document" && filename) {
    attachment.filename = String(filename).replace(/[\\/\r\n]/g, "_").slice(0, 180);
  }

  const startedAt = Date.now();
  let response;
  try {
    response = await fetch(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient,
          type,
          ...(contextMessageId ? { context: { message_id: contextMessageId } } : {}),
          [type]: attachment
        })
      }
    );
  } catch (error) {
    logWhatsAppLatency(startedAt, type, "network_error");
    throw error;
  }
  const result = await readSendResponse(
    response,
    startedAt,
    type,
    "WhatsApp media message could not be sent."
  );

  const messageId = result?.messages?.[0]?.id;
  if (!messageId) {
    const error = new Error("WhatsApp did not return a message ID.");
    error.retryable = true;
    throw error;
  }
  return { messageId, response: result };
}


function getTemplateConfiguration(credentials) {
  const accessToken = credentials?.accessToken || process.env.WHATSAPP_ACCESS_TOKEN;
  const businessAccountId = credentials?.businessAccountId || process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
  const phoneNumberId = credentials?.phoneNumberId || process.env.PHONE_NUMBER_ID;
  if (!accessToken || !businessAccountId || !phoneNumberId) {
    const error = new Error("WhatsApp Business Account ID and API access token are required for template management.");
    error.statusCode = 503;
    throw error;
  }
  return { accessToken, businessAccountId, phoneNumberId };
}

async function listWhatsAppTemplates(credentials) {
  const { accessToken, businessAccountId } = getTemplateConfiguration(credentials);
  const templates = [];
  let nextUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(businessAccountId)}/message_templates?fields=name,status,language,category,components&limit=100`;
  for (let page = 0; nextUrl && page < 10; page += 1) {
    const response = await fetch(nextUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result?.error?.message || "WhatsApp templates could not be loaded.");
      error.statusCode = 502;
      throw error;
    }
    if (Array.isArray(result.data)) templates.push(...result.data);
    nextUrl = typeof result.paging?.next === "string" ? result.paging.next : null;
  }
  return templates.map((item) => ({
    name: String(item.name || ""),
    status: String(item.status || ""),
    language: String(item.language || ""),
    category: String(item.category || ""),
    components: Array.isArray(item.components) ? item.components : []
  }));
}

async function sendWhatsAppTemplate(to, name, language, components = [], credentials) {
  const { accessToken, phoneNumberId } = getTemplateConfiguration(credentials);
  const recipient = normalizePhoneNumber(to);
  if (!recipient || !/^[a-z0-9_]{1,512}$/.test(String(name || "")) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(String(language || ""))) {
    throw definitiveError("A valid recipient, approved template name, and language are required.");
  }
  if (!Array.isArray(components) || components.length > 10 || components.some((item) => !item || typeof item !== "object" || Array.isArray(item) || !["header", "body", "button"].includes(item.type) || !Array.isArray(item.parameters || []) || (item.parameters || []).length > 10)) {
    throw definitiveError("Template components are invalid.");
  }
  const approved = await listWhatsAppTemplates(credentials);
  if (!approved.some((item) => item.name === name && item.language === language && item.status === "APPROVED")) {
    throw definitiveError("Only templates approved by WhatsApp can be sent.");
  }
  const startedAt = Date.now();
  let response;
  try {
    response = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "template",
        template: { name, language: { code: language }, ...(components.length ? { components } : {}) }
      })
    });
  } catch (error) {
    logWhatsAppLatency(startedAt, "template", "network_error");
    throw error;
  }
  const result = await readSendResponse(response, startedAt, "template", "WhatsApp template could not be sent.");
  const messageId = result?.messages?.[0]?.id;
  if (!messageId) {
    const error = new Error("WhatsApp did not return a template message ID.");
    error.retryable = true;
    throw error;
  }
  return { messageId, response: result };
}

async function checkWhatsAppConnection(credentials) {
  const accessToken = credentials?.accessToken || process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = credentials?.phoneNumberId || process.env.PHONE_NUMBER_ID;
  if (!accessToken || !phoneNumberId) {
    return {
      connected: false,
      error: { code: "MISSING_CONFIGURATION", message: "WhatsApp Cloud API credentials are not configured." }
    };
  }

  const response = await fetch(
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const result = await response.json();
  if (!response.ok) {
    return {
      connected: false,
      error: {
        code: result?.error?.code || response.status,
        subcode: result?.error?.error_subcode || null,
        message: String(result?.error?.message || "WhatsApp Cloud API check failed.").slice(0, 300)
      }
    };
  }

  return {
    connected: true,
    phoneNumber: String(result.display_phone_number || ""),
    verifiedName: String(result.verified_name || "")
  };
}

module.exports = {
  normalizePhoneNumber,
  sendWhatsAppText,
  sendWhatsAppMedia,
  checkWhatsAppConnection,
  listWhatsAppTemplates,
  sendWhatsAppTemplate
};
