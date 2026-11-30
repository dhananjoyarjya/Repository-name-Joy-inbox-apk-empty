const test = require("node:test");
const assert = require("node:assert/strict");
const { validateMetaId, exchangeEmbeddedSignup, subscribeWhatsAppApp } = require("../src/meta-onboarding");

test("validates Meta business and phone identifiers", () => {
  assert.equal(validateMetaId("123456789012345", "WABA ID"), "123456789012345");
  assert.throws(() => validateMetaId("../bad", "WABA ID"), /valid Meta WABA ID/);
});

test("exchanges signup code and verifies phone belongs to selected WABA", async () => {
  const calls = [];
  const fakeFetch = async url => {
    calls.push(String(url));
    if (String(url).includes("/oauth/access_token")) {
      return { ok: true, async json() { return { access_token: "EAAG" + "x".repeat(40) }; } };
    }
    if (String(url).includes("/phone_numbers")) {
      return { ok: true, async json() {
        return { data: [{ id: "123456789012345", display_phone_number: "+1 555 0100", verified_name: "Example Co" }] };
      } };
    }
    return { ok: true, async json() { return { id: "999999999999999" }; } };
  };
  const result = await exchangeEmbeddedSignup({
    code: "AQD-valid-one-time-code",
    wabaId: "999999999999999",
    phoneNumberId: "123456789012345"
  }, { appId: "123456789012345", appSecret: "s".repeat(32), fetch: fakeFetch });
  assert.equal(result.wabaId, "999999999999999");
  assert.equal(result.phoneNumberId, "123456789012345");
  assert.equal(result.displayPhoneNumber, "+1 555 0100");
  assert.equal(result.verifiedName, "Example Co");
  assert.equal(calls.length, 3);
  assert.ok(calls[0].includes("client_secret="));
});

test("rejects a phone number not included in the selected WABA", async () => {
  let call = 0;
  const fakeFetch = async () => {
    call += 1;
    if (call === 1) return { ok: true, async json() { return { access_token: "EAAG" + "x".repeat(40) }; } };
    if (call === 2) return { ok: true, async json() { return { id: "999999999999999" }; } };
    return { ok: true, async json() { return { data: [{ id: "111111111111111" }] }; } };
  };
  await assert.rejects(
    exchangeEmbeddedSignup({
      code: "AQD-valid-one-time-code",
      wabaId: "999999999999999",
      phoneNumberId: "123456789012345"
    }, { appId: "123456789012345", appSecret: "s".repeat(32), fetch: fakeFetch }),
    /does not belong/
  );
});

test("rejects malformed authorization codes before network calls", async () => {
  let called = false;
  await assert.rejects(
    exchangeEmbeddedSignup({ code: "bad code", wabaId: "999999999999999", phoneNumberId: "123456789012345" }, {
      appId: "123456789012345",
      appSecret: "s".repeat(32),
      fetch: async () => { called = true; }
    }),
    /authorization code/
  );
  assert.equal(called, false);
});

test("subscribes the authorized WABA to the Joy Inbox webhook app", async () => {
  let request;
  const result = await subscribeWhatsAppApp("999999999999999", "EAAG" + "x".repeat(40), {
    fetch: async (url, options) => {
      request = { url: String(url), method: options.method };
      return { ok: true, async json() { return { success: true }; } };
    }
  });
  assert.equal(result, true);
  assert.equal(request.method, "POST");
  assert.equal(new URL(request.url).pathname.endsWith("subscribed_apps"), true);
});

test("fails closed when Meta webhook subscription is rejected", async () => {
  await assert.rejects(
    subscribeWhatsAppApp("999999999999999", "EAAG" + "x".repeat(40), {
      fetch: async () => ({ ok: false, async json() { return { error: { message: "permission denied" } }; } })
    }),
    /could not subscribe/
  );
});
