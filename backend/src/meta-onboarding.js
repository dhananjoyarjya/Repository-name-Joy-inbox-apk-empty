const { getMetaAppSecret, createWhatsAppCredentialSecret } = require("./secrets");
const { registerWhatsAppNumber } = require("./whatsapp-registry");

function validateMetaId(value, label) {
  if (typeof value !== "string" || !/^\d{5,32}$/.test(value)) {
    const error = new Error(`A valid Meta ${label} is required.`);
    error.statusCode = 400;
    throw error;
  }
  return value;
}

async function graphRequest(path, accessToken, options = {}) {
  const version = process.env.GRAPH_API_VERSION || "v26.0";
  if (!/^v\d+\.\d+$/.test(version)) throw new Error("GRAPH_API_VERSION is invalid.");
  const url = new URL(`https://graph.facebook.com/${version}/${path}`);
  url.searchParams.set("access_token", accessToken);
  const response = await (options.fetch || fetch)(url, { method: "GET" });
  let data;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok || data?.error) {
    const error = new Error("Meta could not verify the selected WhatsApp business assets.");
    error.statusCode = response.status >= 400 && response.status < 500 ? 400 : 502;
    throw error;
  }
  return data;
}

async function subscribeWhatsAppApp(wabaId, accessToken, options = {}) {
  const version = process.env.GRAPH_API_VERSION || "v26.0";
  if (!/^v[0-9]+[.][0-9]+$/.test(version)) throw new Error("GRAPH_API_VERSION is invalid.");
  const url = new URL(`https://graph.facebook.com/${version}/${validateMetaId(wabaId, "WABA ID")}/subscribed_apps`);
  url.searchParams.set("access_token", accessToken);
  const response = await (options.fetch || fetch)(url, { method: "POST" });
  let data;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok || data?.error || data?.success !== true) {
    const error = new Error("Meta could not subscribe the WhatsApp Business Account to Joy Inbox webhooks. Check app webhook setup and permissions.");
    error.statusCode = response.status >= 400 && response.status < 500 ? 400 : 502;
    throw error;
  }
  return true;
}

async function exchangeEmbeddedSignup({ code, wabaId, phoneNumberId }, options = {}) {
  if (typeof code !== "string" || code.length < 10 || code.length > 4096 || /\s/.test(code)) {
    const error = new Error("A valid, unused Meta signup authorization code is required.");
    error.statusCode = 400;
    throw error;
  }
  const appId = options.appId || process.env.META_APP_ID;
  if (typeof appId !== "string" || !/^\d{5,32}$/.test(appId)) {
    const error = new Error("META_APP_ID is not configured.");
    error.statusCode = 503;
    throw error;
  }
  const validWabaId = validateMetaId(wabaId, "WABA ID");
  const validPhoneNumberId = validateMetaId(phoneNumberId, "phone number ID");
  const appSecret = options.appSecret || await getMetaAppSecret(options);
  const version = process.env.GRAPH_API_VERSION || "v26.0";
  const tokenUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
  tokenUrl.searchParams.set("client_id", appId);
  tokenUrl.searchParams.set("client_secret", appSecret);
  tokenUrl.searchParams.set("code", code);
  const response = await (options.fetch || fetch)(tokenUrl, { method: "GET" });
  let tokenData;
  try { tokenData = await response.json(); } catch { tokenData = null; }
  if (!response.ok || typeof tokenData?.access_token !== "string" ||
      tokenData.access_token.length < 20 || tokenData.access_token.length > 8192) {
    const error = new Error("Meta authorization code exchange failed. Restart WhatsApp signup and try again.");
    error.statusCode = 400;
    throw error;
  }
  const [waba, phoneList] = await Promise.all([
    graphRequest(validWabaId + "?fields=id", tokenData.access_token, options),
    graphRequest(validWabaId + "/phone_numbers?fields=id,display_phone_number,verified_name", tokenData.access_token, options)
  ]);
  const phone = (phoneList.data || []).find(item => item.id === validPhoneNumberId);
  if (waba.id !== validWabaId || !phone) {
    const error = new Error("The selected phone number does not belong to the authorized WhatsApp Business Account.");
    error.statusCode = 403;
    throw error;
  }
  return {
    accessToken: tokenData.access_token,
    wabaId: validWabaId,
    phoneNumberId: validPhoneNumberId,
    displayPhoneNumber: typeof phone.display_phone_number === "string" ? phone.display_phone_number : null,
    verifiedName: typeof phone.verified_name === "string" ? phone.verified_name : null
  };
}

async function connectCustomerWhatsApp(workspaceId, signup, options = {}) {
  const verified = await exchangeEmbeddedSignup(signup, options);
  await subscribeWhatsAppApp(verified.wabaId, verified.accessToken, options);
  const secret = await createWhatsAppCredentialSecret({
    accessToken: verified.accessToken,
    phoneNumberId: verified.phoneNumberId,
    workspaceId
  }, options);
  await registerWhatsAppNumber({
    phoneNumberId: verified.phoneNumberId,
    workspaceId,
    businessAccountId: verified.wabaId,
    credentialSecretArn: secret.arn
  });
  return {
    connected: true,
    phoneNumberId: verified.phoneNumberId,
    businessAccountId: verified.wabaId,
    displayPhoneNumber: verified.displayPhoneNumber,
    verifiedName: verified.verifiedName
  };
}

module.exports = { validateMetaId, exchangeEmbeddedSignup, subscribeWhatsAppApp, connectCustomerWhatsApp };
