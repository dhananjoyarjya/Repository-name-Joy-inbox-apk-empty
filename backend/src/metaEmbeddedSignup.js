"use strict";

const { storeTenantWhatsAppCredentials } = require("./whatsappConnections");

const GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || "v27.0";

function requiredConfig() {
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (!appId || !appSecret) {
    const error = new Error("Meta Embedded Signup is not configured on the Joy Inbox backend.");
    error.statusCode = 503;
    error.code = "META_NOT_CONFIGURED";
    throw error;
  }
  return { appId, appSecret };
}

async function graphRequest(url, options = {}) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    const error = new Error("Meta could not be reached. Please try again.");
    error.statusCode = 502;
    throw error;
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) {
    const error = new Error(String(payload.error?.message || "Meta rejected the WhatsApp onboarding request.").slice(0, 300));
    error.statusCode = 502;
    error.metaCode = payload.error?.code || null;
    throw error;
  }
  return payload;
}

async function exchangeEmbeddedSignup({ tenantId, code, phoneNumberId, wabaId, businessId, registrationPin }) {
  const { appId, appSecret } = requiredConfig();
  if (typeof code !== "string" || code.length < 10 || code.length > 4096) {
    const error = new Error("The Meta authorization code is missing or invalid. Please restart WhatsApp signup.");
    error.statusCode = 400;
    throw error;
  }
  const phoneId = String(phoneNumberId || "");
  const accountId = String(wabaId || "");
  const portfolioId = String(businessId || "");
  if (!/^\d{5,30}$/.test(phoneId) || !/^\d{5,30}$/.test(accountId) || !/^\d{5,30}$/.test(portfolioId)) {
    const error = new Error("Meta did not return valid business, WABA and phone-number identifiers.");
    error.statusCode = 400;
    throw error;
  }
  if (!/^\d{6}$/.test(String(registrationPin || ""))) {
    const error = new Error("Enter the six-digit WhatsApp two-step verification PIN to register this number.");
    error.statusCode = 400;
    throw error;
  }

  const tokenUrl = new URL(`https://graph.facebook.com/${GRAPH_API_VERSION}/oauth/access_token`);
  tokenUrl.search = new URLSearchParams({ client_id: appId, client_secret: appSecret, code }).toString();
  const tokenResult = await graphRequest(tokenUrl.toString());
  if (typeof tokenResult.access_token !== "string" || !tokenResult.access_token) {
    const error = new Error("Meta did not return a business access token.");
    error.statusCode = 502;
    throw error;
  }
  const accessToken = tokenResult.access_token;
  const headers = { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" };

  const [waba, phoneNumbers] = await Promise.all([
    graphRequest(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(accountId)}?fields=id,name`, { headers }),
    graphRequest(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(accountId)}/phone_numbers?fields=id,display_phone_number,verified_name&limit=100`, { headers })
  ]);
  const phone = (Array.isArray(phoneNumbers.data) ? phoneNumbers.data : []).find((item) => String(item.id) === phoneId);
  if (!phone || String(waba.id) !== accountId) {
    const error = new Error("The selected WhatsApp phone number does not belong to the returned business account.");
    error.statusCode = 403;
    throw error;
  }

  await graphRequest(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(accountId)}/subscribed_apps`, {
    method: "POST",
    headers
  });
  await graphRequest(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(phoneId)}/register`, {
    method: "POST",
    headers,
    body: JSON.stringify({ messaging_product: "whatsapp", pin: String(registrationPin) })
  });

  return storeTenantWhatsAppCredentials(tenantId, { accessToken, tokenType: tokenResult.token_type }, {
    phoneNumberId: phoneId,
    wabaId: accountId,
    businessId: portfolioId,
    displayPhoneNumber: phone.display_phone_number,
    verifiedName: phone.verified_name
  });
}

module.exports = { exchangeEmbeddedSignup };
