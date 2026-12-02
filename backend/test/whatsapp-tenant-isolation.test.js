"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const tenantCredentials = {
  accessToken: "tenant-access-token",
  phoneNumberId: "tenant-phone-id",
  businessAccountId: "tenant-waba-id"
};

function usePlatformFallbackSentinels(t) {
  const previousToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const previousPhoneId = process.env.PHONE_NUMBER_ID;
  const previousWabaId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
  process.env.WHATSAPP_ACCESS_TOKEN = "platform-access-token";
  process.env.PHONE_NUMBER_ID = "platform-phone-id";
  process.env.WHATSAPP_BUSINESS_ACCOUNT_ID = "platform-waba-id";
  t.after(() => {
    if (previousToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
    else process.env.WHATSAPP_ACCESS_TOKEN = previousToken;
    if (previousPhoneId === undefined) delete process.env.PHONE_NUMBER_ID;
    else process.env.PHONE_NUMBER_ID = previousPhoneId;
    if (previousWabaId === undefined) delete process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
    else process.env.WHATSAPP_BUSINESS_ACCOUNT_ID = previousWabaId;
  });
}

function mockFetch(t, handler) {
  const previousFetch = global.fetch;
  global.fetch = handler;
  t.after(() => { global.fetch = previousFetch; });
}

test("text and media sends use the tenant's WhatsApp credentials", async (t) => {
  usePlatformFallbackSentinels(t);
  const requests = [];
  mockFetch(t, async (url, options) => {
    requests.push({ url: String(url), authorization: options.headers.Authorization });
    return { ok: true, json: async () => ({ messages: [{ id: "wamid.tenant" }] }) };
  });
  const { sendWhatsAppText, sendWhatsAppMedia } = require("../src/whatsapp");

  await sendWhatsAppText("14155550123", "hello", null, tenantCredentials);
  await sendWhatsAppMedia("14155550123", "image", "media-1", "", "", null, tenantCredentials);

  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.match(request.url, /\/tenant-phone-id\/messages$/);
    assert.equal(request.authorization, "Bearer tenant-access-token");
    assert.doesNotMatch(request.url, /platform-phone-id/);
  }
});

test("template reads and sends use the tenant WABA and phone number", async (t) => {
  usePlatformFallbackSentinels(t);
  const requests = [];
  mockFetch(t, async (url, options) => {
    requests.push({ url: String(url), authorization: options.headers.Authorization });
    if (options.method !== "POST") {
      return {
        ok: true,
        json: async () => ({ data: [{ name: "approved_template", status: "APPROVED", language: "en_US" }] })
      };
    }
    return { ok: true, json: async () => ({ messages: [{ id: "wamid.template" }] }) };
  });
  const { sendWhatsAppTemplate } = require("../src/whatsapp");

  await sendWhatsAppTemplate("14155550123", "approved_template", "en_US", [], tenantCredentials);

  assert.match(requests[0].url, /\/tenant-waba-id\/message_templates/);
  assert.match(requests[1].url, /\/tenant-phone-id\/messages$/);
  assert.ok(requests.every((request) => request.authorization === "Bearer tenant-access-token"));
});

test("WhatsApp media uploads use the tenant phone number and token", async (t) => {
  usePlatformFallbackSentinels(t);
  let request;
  mockFetch(t, async (url, options) => {
    request = { url: String(url), authorization: options.headers.Authorization };
    return { ok: true, json: async () => ({ id: "media-tenant" }) };
  });
  const { uploadWhatsAppMedia } = require("../src/media");

  await uploadWhatsAppMedia(Buffer.from("tenant document"), "text/plain", "note.txt", tenantCredentials);

  assert.match(request.url, /\/tenant-phone-id\/media$/);
  assert.equal(request.authorization, "Bearer tenant-access-token");
});

test("legacy owner inbound media uses only the configured owner fallback token", async (t) => {
  const awsStorage = require("../src/awsStorage");
  const connections = require("../src/whatsappConnections");
  const retentionPolicy = require("../src/retentionPolicy");
  const mediaPath = require.resolve("../src/media");
  const originalPut = awsStorage.putMediaObject;
  const originalGetCredentials = connections.getTenantWhatsAppCredentials;
  const originalGetRetentionDays = retentionPolicy.getTenantRetentionDays;
  const originalFetch = global.fetch;
  const previousOwnerSub = process.env.COGNITO_OWNER_SUB;
  const previousToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const storedObjects = [];
  const requests = [];
  awsStorage.putMediaObject = async (object) => {
    storedObjects.push(object);
    return { storagePath: object.key, mimeType: object.contentType, size: object.buffer.length };
  };
  retentionPolicy.getTenantRetentionDays = async () => 90;
  connections.getTenantWhatsAppCredentials = async () => {
    throw new Error("Legacy owner must not load a customer credential");
  };
  process.env.COGNITO_OWNER_SUB = "owner-workspace";
  process.env.WHATSAPP_ACCESS_TOKEN = "owner-fallback-token";
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), authorization: options.headers.Authorization });
    if (requests.length === 1) {
      return new Response(JSON.stringify({
        url: "https://media.example.test/object",
        file_size: 8,
        mime_type: "text/plain"
      }), { status: 200 });
    }
    return new Response("owner media", { status: 200, headers: { "content-type": "text/plain" } });
  };
  delete require.cache[mediaPath];
  const { downloadWhatsAppMedia } = require(mediaPath);
  t.after(() => {
    awsStorage.putMediaObject = originalPut;
    connections.getTenantWhatsAppCredentials = originalGetCredentials;
    retentionPolicy.getTenantRetentionDays = originalGetRetentionDays;
    global.fetch = originalFetch;
    if (previousOwnerSub === undefined) delete process.env.COGNITO_OWNER_SUB;
    else process.env.COGNITO_OWNER_SUB = previousOwnerSub;
    if (previousToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
    else process.env.WHATSAPP_ACCESS_TOKEN = previousToken;
    delete require.cache[mediaPath];
  });

  const result = await downloadWhatsAppMedia("media-id", "owner-workspace", "14155550123", "wamid.inbound");

  assert.equal(result.storagePath, "tenants/owner-workspace/messages/14155550123/wamidinbound");
  assert.equal(storedObjects.length, 1);
  assert.ok(requests.every((request) => request.authorization === "Bearer owner-fallback-token"));
});
