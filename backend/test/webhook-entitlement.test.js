"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const repository = require("../src/awsRepository");
const whatsapp = require("../src/whatsapp");
const connections = require("../src/whatsappConnections");
const subscription = require("../src/subscription");
const webhookPath = require.resolve("../src/webhook");

function loadWebhookWithStubs(t, { reserve, send }) {
  const saved = {
    listNamedRecords: repository.listNamedRecords,
    claimSendRequest: repository.claimSendRequest,
    updateSendRequest: repository.updateSendRequest,
    saveMessage: repository.saveMessage,
    saveChat: repository.saveChat,
    sendWhatsAppText: whatsapp.sendWhatsAppText,
    getTenantWhatsAppCredentials: connections.getTenantWhatsAppCredentials,
    reserveOutboundMessage: subscription.reserveOutboundMessage,
    ownerSub: process.env.COGNITO_OWNER_SUB
  };
  const updatedRequests = [];
  let credentialLookups = 0;
  const workflows = [{
    id: "workflow-1",
    enabled: true,
    trigger: "incoming_message",
    action: { type: "send_text", text: "Automated reply" }
  }];
  repository.listNamedRecords = async () => ({ items: workflows });
  repository.claimSendRequest = async () => ({ state: "claimed" });
  repository.updateSendRequest = async (...args) => { updatedRequests.push(args); };
  repository.saveMessage = async () => {};
  repository.saveChat = async () => {};
  whatsapp.sendWhatsAppText = send;
  connections.getTenantWhatsAppCredentials = async () => {
    credentialLookups += 1;
    return { accessToken: "tenant-token", phoneNumberId: "tenant-phone-id" };
  };
  subscription.reserveOutboundMessage = reserve;
  process.env.COGNITO_OWNER_SUB = "owner-workspace";
  delete require.cache[webhookPath];
  const webhook = require(webhookPath);
  t.after(() => {
    repository.listNamedRecords = saved.listNamedRecords;
    repository.claimSendRequest = saved.claimSendRequest;
    repository.updateSendRequest = saved.updateSendRequest;
    repository.saveMessage = saved.saveMessage;
    repository.saveChat = saved.saveChat;
    whatsapp.sendWhatsAppText = saved.sendWhatsAppText;
    connections.getTenantWhatsAppCredentials = saved.getTenantWhatsAppCredentials;
    subscription.reserveOutboundMessage = saved.reserveOutboundMessage;
    if (saved.ownerSub === undefined) delete process.env.COGNITO_OWNER_SUB;
    else process.env.COGNITO_OWNER_SUB = saved.ownerSub;
    delete require.cache[webhookPath];
  });
  return { ...webhook, updatedRequests, get credentialLookups() { return credentialLookups; } };
}

function inboundMessage() {
  return {
    id: "wamid.inbound",
    type: "text",
    timestamp: String(Math.floor(Date.now() / 1000)),
    text: { body: "hello" }
  };
}

test("customer automated replies stop when the subscription quota is unavailable", async (t) => {
  let sendCount = 0;
  const api = loadWebhookWithStubs(t, {
    reserve: async () => {
      const error = new Error("Quota exceeded");
      error.statusCode = 402;
      throw error;
    },
    send: async () => { sendCount += 1; return { messageId: "wamid.outbound" }; }
  });

  await api.runIncomingAutomations("tenant-a", "14155550123", inboundMessage());

  assert.equal(sendCount, 0);
  assert.equal(api.credentialLookups, 0);
  assert.equal(api.updatedRequests[0][3].status, "failed");
});

test("legacy owner automated replies use the owner fallback without customer entitlement reservation", async (t) => {
  let reservationCount = 0;
  let sentCredentials = "not-called";
  const api = loadWebhookWithStubs(t, {
    reserve: async () => { reservationCount += 1; return { release: async () => true }; },
    send: async (_phone, _text, _context, credentials) => {
      sentCredentials = credentials;
      return { messageId: "wamid.owner-outbound" };
    }
  });

  await api.runIncomingAutomations("owner-workspace", "14155550123", inboundMessage());

  assert.equal(reservationCount, 0);
  assert.equal(api.credentialLookups, 0);
  assert.equal(sentCredentials, undefined);
  assert.equal(api.updatedRequests[0][3].status, "completed");
});

test("definitive automation send failures refund reserved customer quota", async (t) => {
  let released = false;
  const api = loadWebhookWithStubs(t, {
    reserve: async () => ({ release: async () => { released = true; return true; } }),
    send: async () => {
      const error = new Error("WhatsApp rejected the request");
      error.definitive = true;
      throw error;
    }
  });

  await api.runIncomingAutomations("tenant-a", "14155550123", inboundMessage());

  assert.equal(released, true);
  assert.equal(api.credentialLookups, 1);
  assert.equal(api.updatedRequests[0][3].status, "failed");
});
