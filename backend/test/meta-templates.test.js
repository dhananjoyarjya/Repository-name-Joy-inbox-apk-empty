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

test("follows safe Meta pagination and deduplicates templates", async () => {
  const requested = [];
  const templates = await listWhatsAppTemplates({
    businessAccountId: "1234567",
    accessToken: "tenant-secret-token-123456789"
  }, {
    fetch: async (url) => {
      const parsed = new URL(url);
      requested.push(parsed.toString());
      if (requested.length === 1) return {
        ok: true,
        json: async () => ({
          data: [{ id: "tpl-1", name: "welcome", status: "APPROVED" }],
          paging: { next: "https://graph.facebook.com/v26.0/1234567/message_templates?after=cursor-2" }
        })
      };
      return { ok: true, json: async () => ({ data: [
        { id: "tpl-1", name: "welcome", status: "APPROVED" },
        { id: "tpl-2", name: "follow_up", status: "APPROVED" }
      ] }) };
    }
  });
  assert.equal(requested.length, 2);
  assert.deepEqual(templates.map(item => item.id), ["tpl-1", "tpl-2"]);
});

test("rejects unsafe Meta pagination URLs before forwarding tenant credentials", async () => {
  let calls = 0;
  await assert.rejects(listWhatsAppTemplates({
    businessAccountId: "1234567",
    accessToken: "tenant-secret-token-123456789"
  }, {
    fetch: async () => {
      calls += 1;
      return { ok: true, json: async () => ({
        data: [{ id: "tpl-1", name: "welcome", status: "APPROVED" }],
        paging: { next: "https://attacker.example/steal-token" }
      }) };
    }
  }), /unsafe templates pagination URL/);
  assert.equal(calls, 1);
});

const { sendWhatsAppTemplate } = require("../src/whatsapp");

test("sends a WhatsApp template with tenant credentials and template components", async () => {
  const originalFetch = global.fetch;
  let request;
  global.fetch = async (url, options) => {
    request = { url: String(url), options };
    return { ok: true, json: async () => ({ messages: [{ id: "wamid.template.1" }] }) };
  };
  try {
    const result = await sendWhatsAppTemplate("+919876543210", {
      name: "welcome_customer",
      language: "en_US",
      components: [{ type: "body", parameters: [{ type: "text", text: "Asha" }] }]
    }, { accessToken: "tenant-access-token-123456789", phoneNumberId: "123456789" });
    assert.equal(result.messageId, "wamid.template.1");
    assert.match(request.url, /123456789\/messages$/);
    assert.equal(request.options.headers.Authorization, "Bearer tenant-access-token-123456789");
    const payload = JSON.parse(request.options.body);
    assert.equal(payload.type, "template");
    assert.equal(payload.template.name, "welcome_customer");
    assert.equal(payload.template.language.code, "en_US");
    assert.equal(payload.template.components[0].parameters[0].text, "Asha");
  } finally {
    global.fetch = originalFetch;
  }
});

test("rejects malformed template send input before calling Meta", async () => {
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => { calls += 1; throw new Error("should not be called"); };
  try {
    await assert.rejects(sendWhatsAppTemplate("bad", {
      name: "Welcome!",
      language: "en_US"
    }, { accessToken: "tenant-access-token-123456789", phoneNumberId: "123456789" }), /valid WhatsApp template/);
    assert.equal(calls, 0);
  } finally {
    global.fetch = originalFetch;
  }
});
