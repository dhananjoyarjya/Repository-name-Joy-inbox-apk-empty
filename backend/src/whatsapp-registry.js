const {
  DynamoDBClient
} = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand
} = require("@aws-sdk/lib-dynamodb");

let documentClient;

function getDocumentClient() {
  if (!documentClient) {
    const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1";
    documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
      marshallOptions: { removeUndefinedValues: true }
    });
  }
  return documentClient;
}

function getTableName() {
  const tableName = process.env.DYNAMODB_TABLE || "JoyInboxMessages";
  if (!/^[A-Za-z0-9_.-]{3,255}$/.test(tableName)) {
    throw new Error("DYNAMODB_TABLE is invalid.");
  }
  return tableName;
}

function normalizePhoneNumberId(phoneNumberId) {
  if (typeof phoneNumberId !== "string" || !/^\\d{5,32}$/.test(phoneNumberId)) {
    throw new Error("A valid Meta phone_number_id is required.");
  }
  return phoneNumberId;
}

function normalizeWorkspaceId(workspaceId) {
  if (typeof workspaceId !== "string" || !/^[a-f0-9]{32}$/.test(workspaceId)) {
    throw new Error("A valid workspace ID is required.");
  }
  return workspaceId;
}

function whatsappNumberKey(phoneNumberId) {
  return {
    PK: `WHATSAPP_NUMBER#${normalizePhoneNumberId(phoneNumberId)}`,
    SK: "PROFILE"
  };
}

function buildWhatsAppNumberRecord({ phoneNumberId, workspaceId, businessAccountId, status = "active", credentialSecretArn }) {
  const key = whatsappNumberKey(phoneNumberId);
  const workspace = normalizeWorkspaceId(workspaceId);
  if (businessAccountId !== undefined &&
      (typeof businessAccountId !== "string" || !/^\\d{5,32}$/.test(businessAccountId))) {
    throw new Error("A valid Meta business_account_id is required.");
  }
  if (!["active", "disabled", "pending"].includes(status)) {
    throw new Error("WhatsApp number status is invalid.");
  }
  if (status === "active" && !credentialSecretArn) {
    throw new Error("An active WhatsApp number requires a Secrets Manager credential ARN.");
  }
  if (credentialSecretArn !== undefined &&
      (typeof credentialSecretArn !== "string" || credentialSecretArn.length > 2048 ||
       !/^arn:aws:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:[A-Za-z0-9/_+=.@-]+$/.test(credentialSecretArn))) {
    throw new Error("Credentials must be stored in AWS Secrets Manager and referenced by ARN.");
  }
  const now = new Date().toISOString();
  return {
    ...key,
    entityType: "WHATSAPP_NUMBER",
    phoneNumberId,
    workspaceId: workspace,
    ...(businessAccountId ? { businessAccountId } : {}),
    ...(credentialSecretArn ? { credentialSecretArn } : {}),
    status,
    createdAt: now,
    updatedAt: now
  };
}

async function getWhatsAppNumber(phoneNumberId) {
  const result = await getDocumentClient().send(new GetCommand({
    TableName: getTableName(),
    Key: whatsappNumberKey(phoneNumberId),
    ConsistentRead: true
  }));
  const item = result.Item;
  if (!item || item.entityType !== "WHATSAPP_NUMBER" || item.status !== "active") return null;
  return item;
}

async function registerWhatsAppNumber(input) {
  const item = buildWhatsAppNumberRecord(input);
  await getDocumentClient().send(new PutCommand({
    TableName: getTableName(),
    Item: item,
    ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)"
  }));
  return item;
}

module.exports = {
  normalizePhoneNumberId,
  normalizeWorkspaceId,
  whatsappNumberKey,
  buildWhatsAppNumberRecord,
  getWhatsAppNumber,
  registerWhatsAppNumber
};
