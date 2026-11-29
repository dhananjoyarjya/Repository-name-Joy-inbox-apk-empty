const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseWhatsAppSecret,
  getWhatsAppCredentials
} = require("../src/secrets");

const phoneNumberId = "123456789012345";
const accessToken = "EAAG" + "x".repeat(40);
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
