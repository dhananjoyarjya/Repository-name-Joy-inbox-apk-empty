const test = require("node:test");
const assert = require("node:assert/strict");
const { validateTemplateRequest, listWhatsAppTemplates } = require("../src/meta-templates");

test("template requests require a valid WABA ID and access token", () => {
  assert.throws(() => validateTemplateRequest({ businessAccountId: "bad", accessToken: "x".repeat(30) }));
  assert.throws(() => validateTemplateRequest({ businessAccountId: "1234567", accessToken: "short" }));
  assert.doesNotThrow(() => validateTemplateRequest({ businessAccountId: "1234567", accessToken: "x".repeat(30) }));
});

test("lists and normalizes templates using the tenant token", async () => {
  let requestedUrl;
  let requestedHeaders;
  const templates = await listWhatsAppTemplates({
    businessAccountId: "1234567",
    accessToken: "tenant-secret-token-123456789"
  }, {
    graphApiVersion: "v26.0",
    fetch: async (url, options) => {
      requestedUrl = new URL(url);
      requestedHeaders = options.headers;
      return {
        ok: true,
        json: async () => ({ data: [
          { id: "tpl-1", name: "welcome", status: "APPROVED", category: "UTILITY", language: "en_US", components: [{ type: "BODY" }] },
          { id: "ignored", name: "invalid-without-status" }
        ] })
      };
    }
  });
  assert.equal(requestedUrl.pathname, "/v26.0/1234567/message_templates");
  assert.equal(requestedUrl.searchParams.get("limit"), "100");
  assert.equal(requestedHeaders.Authorization, "Bearer tenant-secret-token-123456789");
  assert.deepEqual(templates, [{
    id: "tpl-1", name: "welcome", status: "APPROVED", category: "UTILITY",
    language: "en_US", components: [{ type: "BODY" }]
  }]);
});

test("does not expose Meta error payloads or credentials", async () => {
  await assert.rejects(
    listWhatsAppTemplates({ businessAccountId: "1234567", accessToken: "tenant-secret-token-123456789" }, {
      fetch: async () => ({ ok: false, status: 400, json: async () => ({ error: { message: "private token detail", code: 100 } }) })
    }),
    error => error.statusCode === 502 && error.metaCode === 100 && !error.message.includes("private token detail")
  );
});
