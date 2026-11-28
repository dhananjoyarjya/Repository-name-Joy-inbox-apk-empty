const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  getReplyMessageFields,
  resolveReplyContext
} = require("../src/replies");
const {
  sendWhatsAppMedia,
  sendWhatsAppText
} = require("../src/whatsapp");

function lookupFor(message) {
  return async (chatId, messageId) => {
    assert.equal(chatId, "+15551230000");
    return messageId === "original-message-id" ? message : null;
  };
}

test("reply resolution reads the original message through the DynamoDB adapter and sends WhatsApp context", async (t) => {
  const originalFetch = global.fetch;
  const originalToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const originalPhoneNumberId = process.env.PHONE_NUMBER_ID;
  process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
  process.env.PHONE_NUMBER_ID = "test-phone-number";
  t.after(() => {
    global.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
    else process.env.WHATSAPP_ACCESS_TOKEN = originalToken;
    if (originalPhoneNumberId === undefined) delete process.env.PHONE_NUMBER_ID;
    else process.env.PHONE_NUMBER_ID = originalPhoneNumberId;
  });

  for (const direction of ["incoming", "outgoing"]) {
    const requestBody = {
      replyToMessageId: "original-message-id",
      contextMessageId: "original-message-id",
      replyToMessageText: "untrusted client text",
      replyToMessageType: "unknown",
      replyToMessageSender: "untrusted sender"
    };
    const reply = await resolveReplyContext(
      "+15551230000",
      requestBody,
      lookupFor({
        messageId: "wa-original-id",
        direction,
        type: "text",
        text: "original text",
        sender: "+15551230000"
      })
    );

    assert.deepEqual(getReplyMessageFields(reply), {
      replyToMessageId: "original-message-id",
      replyToMessageText: "original text",
      replyToMessageSender: direction === "outgoing" ? "You" : "+15551230000",
      replyToMessageType: "text"
    });

    let sentPayload;
    global.fetch = async (_url, options) => {
      sentPayload = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({ messages: [{ id: "wa-reply-id" }] })
      };
    };
    await sendWhatsAppText("+15551230000", "reply text", reply.contextMessageId);
    assert.equal(sentPayload.context.message_id, "wa-original-id");

    await sendWhatsAppMedia(
      "+15551230000",
      "image",
      "uploaded-media-id",
      "",
      "",
      reply.contextMessageId
    );
    assert.equal(sentPayload.context.message_id, "wa-original-id");
  }
});

test("reply resolution falls back to the DynamoDB message key when legacy records omit messageId", async () => {
  const reply = await resolveReplyContext(
    "+15551230000",
    { replyToMessageId: "original-message-id" },
    lookupFor({ direction: "incoming", type: "image", text: "" })
  );

  assert.equal(reply.messageDocumentId, "original-message-id");
  assert.equal(reply.contextMessageId, "original-message-id");
  assert.deepEqual(getReplyMessageFields(reply), {
    replyToMessageId: "original-message-id",
    replyToMessageText: "",
    replyToMessageSender: "+15551230000",
    replyToMessageType: "image"
  });
});

test("messages without a reply reference keep normal send behavior", async () => {
  const reply = await resolveReplyContext("+15551230000", {});
  assert.equal(reply, null);
  assert.deepEqual(getReplyMessageFields(reply), {});
});

test("reply resolution rejects missing original messages", async () => {
  await assert.rejects(
    resolveReplyContext("+15551230000", { replyToMessageId: "missing-id" }, lookupFor(null)),
    (error) => error.statusCode === 404
  );
});
