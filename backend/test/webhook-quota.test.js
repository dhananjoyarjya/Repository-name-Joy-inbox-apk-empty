"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { OWNER_SUB } = require("../src/owner");

function mockModule(request, exports) {
  const filename = require.resolve(request);
  const mocked = new Module(filename);
  mocked.filename = filename;
  mocked.loaded = true;
  mocked.exports = exports;
  require.cache[filename] = mocked;
}

let reservationAttempts = 0;
let sendAttempts = 0;
const updates = [];

mockModule("../src/awsRepository", {
  listNamedRecords: async () => ({
    items: [{
      id: "workflow-1",
      enabled: true,
      trigger: "incoming_message",
      action: { type: "send_text", text: "Automated reply" }
    }]
  }),
  claimSendRequest: async () => ({ state: "claimed" }),
  updateSendRequest: async (_tenantId, _phone, _messageId, fields) => updates.push(fields),
  saveMessage: async () => {},
  saveChat: async () => {}
});
mockModule("../src/whatsapp", {
  normalizePhoneNumber: (value) => String(value || "").replace(/\D/g, ""),
  sendWhatsAppText: async () => {
    sendAttempts += 1;
    return { messageId: "wamid.test" };
  }
});
mockModule("../src/whatsappConnections", {
  getTenantByPhoneNumberId: async () => null,
  getTenantWhatsAppCredentials: async () => ({ accessToken: "test-token", phoneNumberId: "12345" })
});
mockModule("../src/subscription", {
  reserveOutboundMessage: async () => {
    reservationAttempts += 1;
    const error = new Error("Quota exhausted");
    error.statusCode = 402;
    error.retryable = false;
    throw error;
  }
});
mockModule("../src/security", {
  verifyMetaSignature: () => true,
  getRawBody: () => Buffer.alloc(0)
});
mockModule("../src/media", { downloadWhatsAppMedia: async () => null });
mockModule("../src/push", { sendIncomingTextNotification: async () => {} });

const { runIncomingAutomations } = require("../src/webhook");

function inboundMessage() {
  return {
    id: "wamid.inbound",
    type: "text",
    timestamp: String(Math.floor(Date.now() / 1000)),
    text: { body: "hello" }
  };
}

test("webhook automation enforces customer quota and marks denied sends failed for retry", async () => {
  reservationAttempts = 0;
  sendAttempts = 0;
  updates.length = 0;

  await runIncomingAutomations("tenant-customer", "15551234567", inboundMessage());

  assert.equal(reservationAttempts, 1);
  assert.equal(sendAttempts, 0);
  assert.equal(updates.at(-1)?.status, "failed");
});

test("webhook automation preserves the platform-owner quota exemption", async () => {
  reservationAttempts = 0;
  sendAttempts = 0;
  updates.length = 0;

  await runIncomingAutomations(OWNER_SUB, "15551234567", inboundMessage());

  assert.equal(reservationAttempts, 0);
  assert.equal(sendAttempts, 1);
  assert.equal(updates.at(-1)?.status, "completed");
});
