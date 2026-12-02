"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildWorkspaceRecord } = require("../src/handler");

test("buildWorkspaceRecord creates a tenant-isolated Cognito workspace", () => {
  const event = {
    triggerSource: "PostConfirmation_ConfirmSignUp",
    request: {
      userAttributes: {
        sub: "tenant-123",
        email: "Customer@Example.com",
        name: "Customer"
      }
    }
  };
  const record = buildWorkspaceRecord(event, "2026-12-02T00:00:00.000Z");
  assert.equal(record.PK, "OWNER#tenant-123");
  assert.equal(record.SK, "WORKSPACE#profile");
  assert.equal(record.ownerSub, "tenant-123");
  assert.equal(record.ownerEmail, "customer@example.com");
  assert.equal(record.onboardingStatus, "trial_active");
  assert.equal(record.createdAt, "2026-12-02T00:00:00.000Z");
});

test("buildWorkspaceRecord derives a bounded workspace name", () => {
  const event = {
    request: { userAttributes: { sub: "tenant-456", email: "user@example.com" } }
  };
  const record = buildWorkspaceRecord(event);
  assert.equal(record.name, "user");
  assert.equal(record.tenantId, "tenant-456");
});
