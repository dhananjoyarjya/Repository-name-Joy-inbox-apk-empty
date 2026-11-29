const { SecretsManagerClient, GetSecretValueCommand } = require("@aws-sdk/client-secrets-manager");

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

module.exports = { parseWhatsAppSecret, getWhatsAppCredentials };
