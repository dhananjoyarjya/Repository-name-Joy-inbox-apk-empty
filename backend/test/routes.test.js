"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { handler } = require("../src/index");
const cognitoAuth = require("../src/cognitoAuth");

const protectedRoutes = [
  ["GET", "/chats"],
  ["GET", "/messages"],
  ["GET", "/chat"],
  ["GET", "/message"],
  ["GET", "/contacts"],
  ["POST", "/contacts"],
  ["DELETE", "/contacts"],
  ["GET", "/quick-replies"],
  ["POST", "/quick-replies"],
  ["DELETE", "/quick-replies"],
  ["POST", "/send"],
  ["POST", "/fcm-tokens/register"],
  ["POST", "/fcm-tokens/remove"],
  ["POST", "/chat-state"],
  ["POST", "/message-state"],
  ["POST", "/delete-messages"],
  ["POST", "/delete-chats"],
  ["POST", "/send-media"],
  ["GET", "/media"],
  ["GET", "/team-members"],
  ["POST", "/team-members"],
  ["DELETE", "/team-members"],
  ["GET", "/analytics"],
  ["GET", "/workflows"],
  ["POST", "/workflows"],
  ["DELETE", "/workflows"],
  ["GET", "/templates"],
  ["POST", "/send-template"],
  ["GET", "/chat-workspace"],
  ["POST", "/chat-workspace"],
  ["GET", "/notes"],
  ["POST", "/notes"],
  ["DELETE", "/notes"],
  ["GET", "/subscription"],
  ["POST", "/subscription/trial"],
  ["POST", "/whatsapp/embedded-signup"],
  ["GET", "/whatsapp/connection"],
  ["POST", "/subscription/razorpay"],
  ["POST", "/subscription/razorpay/verify"],
  ["POST", "/subscription/razorpay/cancel"],
  ["GET", "/admin/customers"],
  ["POST", "/admin/free-access/grant"],
  ["POST", "/admin/free-access/revoke"],
  ["GET", "/status"],
  ["GET", "/greeting-settings"],
  ["POST", "/greeting-settings"]
];

test("every application API route rejects requests without a Cognito bearer token", async (t) => {
  const previousAuthProvider = process.env.AUTH_PROVIDER;
  const previousConsoleError = console.error;
  const previousConsoleInfo = console.info;
  process.env.AUTH_PROVIDER = "cognito";
  console.error = () => {};
  console.info = () => {};
  t.after(() => {
    if (previousAuthProvider === undefined) delete process.env.AUTH_PROVIDER;
    else process.env.AUTH_PROVIDER = previousAuthProvider;
    console.error = previousConsoleError;
    console.info = previousConsoleInfo;
  });

  for (const [method, path] of protectedRoutes) {
    const response = await handler({
      rawPath: path,
      headers: {},
      requestContext: { http: { method, path } }
    });
    assert.equal(response.statusCode, 401, `${method} ${path} should require authentication`);
  }
});

test("protected Cognito routes verify the bearer ID token", async (t) => {
  const previousAuthProvider = process.env.AUTH_PROVIDER;
  const previousVerifier = cognitoAuth.verifyCognitoIdToken;
  const previousConsoleError = console.error;
  let verifiedToken;
  process.env.AUTH_PROVIDER = "cognito";
  console.error = () => {};
  cognitoAuth.verifyCognitoIdToken = async (token) => {
    verifiedToken = token;
    throw new Error("Invalid token");
  };
  t.after(() => {
    if (previousAuthProvider === undefined) delete process.env.AUTH_PROVIDER;
    else process.env.AUTH_PROVIDER = previousAuthProvider;
    cognitoAuth.verifyCognitoIdToken = previousVerifier;
    console.error = previousConsoleError;
  });

  const response = await handler({
    rawPath: "/chats",
    headers: { authorization: "Bearer invalid-id-token" },
    requestContext: { http: { method: "GET", path: "/chats" } }
  });
  assert.equal(verifiedToken, "invalid-id-token");
  assert.equal(response.statusCode, 401);
});

test("CORS preflight allows only the configured Cloudflare Pages origin", async (t) => {
  const previousOrigins = process.env.CORS_ORIGINS;
  const pagesOrigin = "https://repository-name-joy-inbox-apk-empty.pages.dev";
  process.env.CORS_ORIGINS = pagesOrigin;
  t.after(() => {
    if (previousOrigins === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = previousOrigins;
  });

  const response = await handler({
    rawPath: "/send",
    headers: { origin: pagesOrigin },
    requestContext: { http: { method: "OPTIONS", path: "/send" } }
  });
  assert.equal(response.statusCode, 204);
  assert.equal(response.headers["Access-Control-Allow-Origin"], pagesOrigin);
  assert.equal(response.headers["Access-Control-Allow-Methods"], "GET,POST,DELETE,OPTIONS");
  assert.equal(response.headers["Access-Control-Allow-Headers"], "Content-Type,Authorization");
  assert.equal("Access-Control-Allow-Credentials" in response.headers, false);

  const rejected = await handler({
    rawPath: "/send",
    headers: { origin: "https://untrusted.example" },
    requestContext: { http: { method: "OPTIONS", path: "/send" } }
  });
  assert.equal(rejected.statusCode, 204);
  assert.equal("Access-Control-Allow-Origin" in rejected.headers, false);
});

test("public webhook routes reject unverified provider requests", async (t) => {
  const names = ["META_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "RAZORPAY_WEBHOOK_SECRET"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  process.env.META_APP_SECRET = "test-meta-secret";
  process.env.WHATSAPP_VERIFY_TOKEN = "test-verify-token";
  process.env.RAZORPAY_WEBHOOK_SECRET = "test-razorpay-secret";
  t.after(() => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });

  const meta = await handler({
    rawPath: "/webhook",
    body: "{\"entry\":[]}",
    headers: {},
    requestContext: { http: { method: "POST", path: "/webhook" } }
  });
  assert.equal(meta.statusCode, 401);

  const razorpay = await handler({
    rawPath: "/razorpay/webhook",
    body: "{\"event\":\"subscription.activated\"}",
    headers: {},
    requestContext: { http: { method: "POST", path: "/razorpay/webhook" } }
  });
  assert.equal(razorpay.statusCode, 401);

  const verification = await handler({
    rawPath: "/webhook",
    queryStringParameters: { "hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "challenge" },
    headers: {},
    requestContext: { http: { method: "GET", path: "/webhook" } }
  });
  assert.equal(verification.statusCode, 403);
});
