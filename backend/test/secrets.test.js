const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseWhatsAppSecret,
  validateCredentialInput,
  createWhatsAppCredentialSecret,
  getWhatsAppCredentials
} = require("../src/secrets");

const phoneNumberId = "123456789012345";
const accessToken = "EAAG" + "x".repeat(40);
const workspaceId = "a".repeat(32);
const arn = "arn:aws:secretsmanager:ap-south-1:123456789012:secret:joy-inbox/customer-a";

test("parses a valid tenant WhatsApp secret", () => {
  assert.deepEqual(
    parseWhatsAppSecret(JSON.stringify({ accessToken, phoneNumberId }), phoneNumberId),
    { accessToken, phoneNumberId }
  );
});

test("rejects malformed or mismatched tenant credentials", () => {
  assert.throws(() => parseWhatsAppSecret("{", phoneNumberId), /valid JSON/);
  assert.throws(() => parseWhatsAppSecret(JSON.stringify({ accessToken, phoneNumberId: "999999999999999" }), phoneNumberId), /invalid or does not match/);
  assert.throws(() => parseWhatsAppSecret(JSON.stringify({ accessToken: "short", phoneNumberId }), phoneNumberId), /invalid or does not match/);
});

test("validates customer credential inputs and rejects unsafe identifiers", () => {
  assert.deepEqual(validateCredentialInput({ accessToken, phoneNumberId, workspaceId }), {
    accessToken, phoneNumberId, workspaceId
  });
  assert.throws(() => validateCredentialInput({ accessToken: "short", phoneNumberId, workspaceId }), /access token/);
  assert.throws(() => validateCredentialInput({ accessToken, phoneNumberId: "../bad", workspaceId }), /phone_number_id/);
  assert.throws(() => validateCredentialInput({ accessToken, phoneNumberId, workspaceId: "../bad" }), /workspace ID/);
});

test("creates a uniquely scoped Secrets Manager secret without returning the token", async () => {
  let command;
  const client = {
    async send(value) {
      command = value;
      return { ARN: arn };
    }
  };
  const result = await createWhatsAppCredentialSecret(
    { accessToken, phoneNumberId, workspaceId },
    { client }
  );
  assert.deepEqual(result, {
    arn,
    name: `joy-inbox/customers/${workspaceId}/whatsapp/${phoneNumberId}`
  });
  assert.equal(command.input.Name, result.name);
  assert.deepEqual(JSON.parse(command.input.SecretString), { accessToken, phoneNumberId });
  assert.deepEqual(command.input.Tags, [
    { Key: "Application", Value: "JoyInbox" },
    { Key: "WorkspaceId", Value: workspaceId },
    { Key: "PhoneNumberId", Value: phoneNumberId }
  ]);
  assert.equal(JSON.stringify(result).includes(accessToken), false);
});

test("rejects invalid Secrets Manager ARNs returned by AWS", async () => {
  const client = { async send() { return { ARN: "not-an-arn" }; } };
  await assert.rejects(
    createWhatsAppCredentialSecret({ accessToken, phoneNumberId, workspaceId }, { client }),
    /valid credential secret ARN/
  );
});

test("loads credentials only from the registered Secrets Manager ARN", async () => {
  let request;
  const client = {
    async send(command) {
      request = command.input;
      return { SecretString: JSON.stringify({ accessToken, phoneNumberId }) };
    }
  };
  const credentials = await getWhatsAppCredentials({
    status: "active",
    phoneNumberId,
    credentialSecretArn: arn
  }, { client });
  assert.deepEqual(credentials, { accessToken, phoneNumberId });
  assert.deepEqual(request, { SecretId: arn });
});

test("rejects inactive or unconfigured WhatsApp number records before secret lookup", async () => {
  let called = false;
  const client = { async send() { called = true; return {}; } };
  await assert.rejects(
    getWhatsAppCredentials({ status: "disabled", phoneNumberId, credentialSecretArn: arn }, { client }),
    /not configured/
  );
  assert.equal(called, false);
});
