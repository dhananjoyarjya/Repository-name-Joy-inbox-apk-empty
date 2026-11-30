"use strict";

const {
  SecretsManagerClient,
  CreateSecretCommand,
  PutSecretValueCommand,
  GetSecretValueCommand
} = require("@aws-sdk/client-secrets-manager");
const { getRecord, putRecord, createRecordIfAbsent } = require("./awsStorage");
const { ownerPartition } = require("./awsRepository");

const REGION = process.env.AWS_REGION || "ap-south-1";
const secrets = new SecretsManagerClient({ region: REGION });

function validateTenantId(tenantId) {
  if (typeof tenantId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) throw new TypeError("A valid authenticated tenant ID is required.");
  return tenantId;
}

function validateAssetId(value, label) {
  const id = String(value || "");
  if (!/^\d{5,30}$/.test(id)) {
    const error = new Error(`A valid WhatsApp ${label} is required.`);
    error.statusCode = 400;
    throw error;
  }
  return id;
}

function secretName(tenantId) {
  return `joy-inbox/whatsapp/${validateTenantId(tenantId)}`;
}

async function storeTenantWhatsAppCredentials(tenantId, credentials, metadata) {
  const id = validateTenantId(tenantId);
  const phoneNumberId = validateAssetId(metadata.phoneNumberId, "phone number ID");
  const wabaId = validateAssetId(metadata.wabaId, "WhatsApp Business Account ID");
  if (!credentials || typeof credentials.accessToken !== "string" || credentials.accessToken.length < 20) throw new TypeError("A valid WhatsApp business token is required.");
  const reverseKey = { PK: "META_PHONE#" + phoneNumberId, SK: "TENANT" };
  const existingMap = await getRecord(reverseKey.PK, reverseKey.SK);
  if (existingMap && existingMap.tenantId !== id) {
    const conflict = new Error("This WhatsApp phone number is already connected to another Joy Inbox workspace.");
    conflict.statusCode = 409;
    throw conflict;
  }
  if (!existingMap) {
    const created = await createRecordIfAbsent({ ...reverseKey, entityType: "META_PHONE_TENANT", tenantId: id, phoneNumberId });
    if (!created) {
      const racedMap = await getRecord(reverseKey.PK, reverseKey.SK);
      if (racedMap?.tenantId !== id) {
        const conflict = new Error("This WhatsApp phone number is already connected to another Joy Inbox workspace.");
        conflict.statusCode = 409;
        throw conflict;
      }
    }
  }

  const name = secretName(id);
  const secretPayload = JSON.stringify({ accessToken: credentials.accessToken, tokenType: credentials.tokenType || "bearer", storedAt: new Date().toISOString() });
  try {
    await secrets.send(new CreateSecretCommand({
      Name: name,
      Description: "Joy Inbox WhatsApp business integration token for tenant " + id,
      SecretString: secretPayload,
      Tags: [{ Key: "application", Value: "joy-inbox" }, { Key: "tenant", Value: id }]
    }));
  } catch (error) {
    if (error.name !== "ResourceExistsException") throw error;
    await secrets.send(new PutSecretValueCommand({ SecretId: name, SecretString: secretPayload }));
  }

  const partition = ownerPartition(id);
  const connection = {
    PK: partition,
    SK: "WHATSAPP_CONNECTION#current",
    entityType: "WHATSAPP_CONNECTION",
    tenantId: id,
    wabaId,
    phoneNumberId,
    businessId: validateAssetId(metadata.businessId, "business portfolio ID"),
    displayPhoneNumber: String(metadata.displayPhoneNumber || "").slice(0, 40),
    verifiedName: String(metadata.verifiedName || "").slice(0, 100),
    status: "connected",
    secretName: name,
    connectedAt: new Date().toISOString()
  };

  await putRecord(connection);
  return sanitizeConnection(connection);
}

async function getTenantWhatsAppCredentials(tenantId) {
  const id = validateTenantId(tenantId);
  const connection = await getRecord(ownerPartition(id), "WHATSAPP_CONNECTION#current");
  if (!connection || connection.status !== "connected" || !connection.secretName) {
    const error = new Error("Connect your own WhatsApp Business account before sending messages.");
    error.statusCode = 409;
    error.code = "WHATSAPP_NOT_CONNECTED";
    throw error;
  }
  const result = await secrets.send(new GetSecretValueCommand({ SecretId: connection.secretName }));
  const value = JSON.parse(result.SecretString || "{}");
  if (typeof value.accessToken !== "string" || !value.accessToken) {
    const error = new Error("WhatsApp credentials are unavailable. Reconnect your WhatsApp account.");
    error.statusCode = 503;
    throw error;
  }
  return {
    accessToken: value.accessToken,
    phoneNumberId: connection.phoneNumberId,
    businessAccountId: connection.wabaId,
    wabaId: connection.wabaId
  };
}

async function getTenantWhatsAppConnection(tenantId) {
  const id = validateTenantId(tenantId);
  const connection = await getRecord(ownerPartition(id), "WHATSAPP_CONNECTION#current");
  return connection ? sanitizeConnection(connection) : { connected: false, status: "not_connected" };
}

async function getTenantByPhoneNumberId(phoneNumberId) {
  const id = validateAssetId(phoneNumberId, "phone number ID");
  const mapping = await getRecord("META_PHONE#" + id, "TENANT");
  return mapping?.tenantId || null;
}

function sanitizeConnection(connection) {
  return {
    connected: connection.status === "connected",
    status: connection.status,
    wabaId: connection.wabaId,
    phoneNumberId: connection.phoneNumberId,
    displayPhoneNumber: connection.displayPhoneNumber || "",
    verifiedName: connection.verifiedName || "",
    connectedAt: connection.connectedAt || null
  };
}

module.exports = {
  storeTenantWhatsAppCredentials,
  getTenantWhatsAppCredentials,
  getTenantWhatsAppConnection,
  getTenantByPhoneNumberId,
  sanitizeConnection
};
