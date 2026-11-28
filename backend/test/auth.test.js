const assert = require("node:assert/strict");
const { test } = require("node:test");
const { authenticateOwner } = require("../src/auth");

test("Cognito owner authentication rejects requests without a bearer token", async () => {
  await assert.rejects(
    authenticateOwner({ headers: {} }),
    (error) => error.statusCode === 401
  );
});

test("Cognito owner authentication rejects an empty bearer token", async () => {
  await assert.rejects(
    authenticateOwner({ headers: { authorization: "Bearer " } }),
    (error) => error.statusCode === 401
  );
});
