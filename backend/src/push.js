const crypto = require("crypto");
const { getFirebaseAdmin } = require("./firebase");
const { OWNER_SUB } = require("./owner");
const { listNamedRecords, deleteNamedRecord } = require("./awsRepository");

const MAX_MULTICAST_SIZE = 500;

async function removeInvalidTokens(ownerUid, responses) {
  const invalid = responses.filter((response) => ["messaging/invalid-registration-token", "messaging/registration-token-not-registered"].includes(response.error?.code));
  await Promise.all(invalid.map((response) => deleteNamedRecord(ownerUid, "DEVICE", response.deviceId)));
}

async function sendIncomingTextNotification(tenantId, phone, senderName, text, messageId) {
  const page = await listNamedRecords(tenantId || OWNER_SUB, "DEVICE", { limit: 100, ascending: true });
  const devices = page.items.map(({ id, token }) => ({ deviceId: id, token })).filter((device) => typeof device.token === "string" && device.token.length > 0);
  if (devices.length === 0) return;
  const admin = getFirebaseAdmin();
  const title = String(senderName || `+${phone}`).slice(0, 100);
  const body = String(text || "New message").replace(/\s+/g, " ").trim().slice(0, 180);
  const data = { type: "incoming_whatsapp_text", title, body, chatId: phone, messageId };
  for (let offset = 0; offset < devices.length; offset += MAX_MULTICAST_SIZE) {
    const group = devices.slice(offset, offset + MAX_MULTICAST_SIZE);
    const result = await admin.messaging().sendEachForMulticast({ tokens: group.map((device) => device.token), data, webpush: { headers: { Urgency: "high", TTL: "86400" } } });
    await removeInvalidTokens(tenantId || OWNER_SUB, result.responses.map((response, index) => ({ ...response, deviceId: group[index].deviceId })));
  }
}

function getDeviceId(installationId) {
  return crypto.createHash("sha256").update(installationId).digest("hex");
}

function isValidInstallationId(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isValidFcmToken(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 4096 && !/\s/.test(value);
}

module.exports = { getDeviceId, isValidFcmToken, isValidInstallationId, sendIncomingTextNotification };
