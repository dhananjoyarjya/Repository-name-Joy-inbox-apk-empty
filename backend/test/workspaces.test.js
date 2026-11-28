const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeUserSub,
  workspaceIdForUser,
  workspaceKey,
  membershipKey,
  provisionCustomerWorkspace
} = require("../src/workspaces");

test("workspace IDs are deterministic and scoped to one Cognito user", () => {
  const first = workspaceIdForUser("12345678-1234-1234-1234-123456789012");
  assert.equal(first, workspaceIdForUser("12345678-1234-1234-1234-123456789012"));
  assert.notEqual(first, workspaceIdForUser("22345678-1234-1234-1234-123456789012"));
  assert.match(first, /^[a-f0-9]{32}$/);
});

test("workspace and membership keys are namespaced", () => {
  const id = workspaceIdForUser("12345678-1234-1234-1234-123456789012");
  assert.deepEqual(workspaceKey(id), { PK: `WORKSPACE#${id}`, SK: "PROFILE" });
  assert.deepEqual(membershipKey("12345678-1234-1234-1234-123456789012", id), {
    PK: "USER#12345678-1234-1234-1234-123456789012",
    SK: `WORKSPACE#${id}`
  });
});

test("workspace helpers reject invalid identities", () => {
  assert.throws(() => normalizeUserSub("bad"));
  assert.throws(() => workspaceKey("../bad"));
});

test("Cognito events other than confirmed self-signup are ignored", async () => {
  const event = { triggerSource: "PostAuthentication_Authentication", request: { userAttributes: {} } };
  assert.equal(await provisionCustomerWorkspace(event), event);
});
