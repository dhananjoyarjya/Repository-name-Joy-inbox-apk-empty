const {
  SecretsManagerClient,
  GetSecretValueCommand,
  CreateSecretCommand
} = require("@aws-sdk/client-secrets-manager");

let client;

function getSecretsClient() {
  if (!client) {
    client = new SecretsManagerClient({
      region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1"
    });
  }
  return client;
}

function parseWhatsAppSecret(value, expectedPhoneNumberId) {
  let secret;
  try {
    secret = JSON.parse(value);
  } catch {
    throw new Error("WhatsApp credential secret must contain valid JSON.");
  }
  const accessToken = secret?.accessToken;
  const phoneNumberId = secret?.phoneNumberId;
  if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 8192 ||
      typeof phoneNumberId !== "string" || !/^[0-9]{5,32}$/.test(phoneNumberId) ||
      phoneNumberId !== expectedPhoneNumberId) {
    throw new Error("WhatsApp credential secret is invalid or does not match the registered number.");
  }
  return { accessToken, phoneNumberId };
}

function validateCredentialInput({ accessToken, phoneNumberId, workspaceId }) {
  if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 8192) {
    throw new Error("A valid WhatsApp access token is required.");
  }
  if (typeof phoneNumberId !== "string" || !/^[0-9]{5,32}$/.test(phoneNumberId)) {
    throw new Error("A valid Meta phone_number_id is required.");
  }
  if (typeof workspaceId !== "string" || !/^[a-f0-9]{32}$/.test(workspaceId)) {
    throw new Error("A valid workspace ID is required.");
  }
  return { accessToken, phoneNumberId, workspaceId };
}

async function createWhatsAppCredentialSecret(input, options = {}) {
  const credentials = validateCredentialInput(input || {});
  const secretsClient = options.client || getSecretsClient();
  const name = `joy-inbox/customers/${credentials.workspaceId}/whatsapp/${credentials.phoneNumberId}`;
  const result = await secretsClient.send(new CreateSecretCommand({
    Name: name,
    Description: "Joy Inbox customer WhatsApp Cloud API credentials. Managed by the onboarding service.",
    SecretString: JSON.stringify({
      accessToken: credentials.accessToken,
      phoneNumberId: credentials.phoneNumberId
    }),
    Tags: [
      { Key: "Application", Value: "JoyInbox" },
      { Key: "WorkspaceId", Value: credentials.workspaceId },
      { Key: "PhoneNumberId", Value: credentials.phoneNumberId }
    ]
  }));
  if (typeof result.ARN !== "string" ||
      !/^arn:aws:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:[A-Za-z0-9/_+=.@-]+$/.test(result.ARN)) {
    throw new Error("AWS Secrets Manager did not return a valid credential secret ARN.");
  }
  return { arn: result.ARN, name };
}

async function getMetaAppSecret(options = {}) {
  const secretArn = process.env.META_APP_SECRET_ARN;
  if (typeof secretArn !== "string" ||
      !/^arn:aws:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:[A-Za-z0-9/_+=.@-]+$/.test(secretArn)) {
    const error = new Error("Meta app secret is not configured in AWS Secrets Manager.");
    error.statusCode = 503;
    throw error;
  }
  const result = await (options.client || getSecretsClient()).send(
    new GetSecretValueCommand({ SecretId: secretArn })
  );
  if (typeof result.SecretString !== "string") throw new Error("Meta app secret must use SecretString.");
  let value = result.SecretString;
  try { value = JSON.parse(value).appSecret; } catch { /* allow plain secret value */ }
  if (typeof value !== "string" || value.length < 16 || value.length > 512) {
    throw new Error("Meta app secret stored in Secrets Manager is invalid.");
  }
  return value;
}

async function getWhatsAppCredentials(numberRecord, options = {}) {
  if (!numberRecord || numberRecord.status !== "active" ||
      typeof numberRecord.credentialSecretArn !== "string" ||
      !/^arn:aws:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:[A-Za-z0-9/_+=.@-]+$/.test(numberRecord.credentialSecretArn)) {
    throw new Error("Active WhatsApp number credentials are not configured.");
  }
  const secretsClient = options.client || getSecretsClient();
  const result = await secretsClient.send(new GetSecretValueCommand({
    SecretId: numberRecord.credentialSecretArn
  }));
  if (typeof result.SecretString !== "string") {
    throw new Error("WhatsApp credential secret must use SecretString.");
  }
  return parseWhatsAppSecret(result.SecretString, numberRecord.phoneNumberId);
}

module.exports = {
  parseWhatsAppSecret,
  validateCredentialInput,
  createWhatsAppCredentialSecret,
  getMetaAppSecret,
  getWhatsAppCredentials
};
