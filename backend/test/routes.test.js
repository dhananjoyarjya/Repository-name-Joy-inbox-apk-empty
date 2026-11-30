"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { handler } = require("../src/index");

const protectedRoutes = [
  ["GET", "/subscription"],
  ["GET", "/whatsapp/connection"],
  ["POST", "/whatsapp/embedded-signup"],
  ["POST", "/subscription/razorpay"],
  ["POST", "/subscription/razorpay/verify"],
  ["POST", "/subscription/razorpay/cancel"],
  ["GET", "/admin/customers"],
  ["POST", "/admin/free-access/grant"],
  ["POST", "/admin/free-access/revoke"]
];

test("critical authenticated routes dispatch to authentication instead of 404", async () => {
  for (const [method, path] of protectedRoutes) {
    const response = await handler({
      rawPath: path,
      headers: {},
      requestContext: { http: { method, path } }
    });
    assert.equal(response.statusCode, 401, `${method} ${path} should require authentication`);
  }
});
