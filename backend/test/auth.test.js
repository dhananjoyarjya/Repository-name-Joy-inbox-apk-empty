const assert = require("node:assert/strict");
const { test } = require("node:test");
const { authenticateUser, authenticateOwner, authenticateCustomer } = require("../src/auth");

for (const [name, authenticate] of [
  ["user", authenticateUser],
  ["owner", authenticateOwner],
  ["customer", authenticateCustomer]
]) {
  test(`Cognito ${name} authentication rejects requests without a bearer token`, async () => {
    await assert.rejects(
      authenticate({ headers: {} }),
      (error) => error.statusCode === 401
    );
  });

  test(`Cognito ${name} authentication rejects an empty bearer token`, async () => {
    await assert.rejects(
      authenticate({ headers: { authorization: "Bearer " } }),
      (error) => error.statusCode === 401
    );
  });
}
