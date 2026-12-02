"use strict";

const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");

function nowIso() {
  return new Date().toISOString();
}

function createDocumentClient(region) {
  const client = new DynamoDBClient({ region });
  return DynamoDBDocumentClient.from(client, {
    marshallOptions: { removeUndefinedValues: true }
  });
}

function buildWorkspaceRecord(event, timestamp = nowIso()) {
  const attributes = event?.request?.userAttributes || {};
  const tenantId = String(attributes.sub || "");
  const email = String(attributes.email || "").trim().toLowerCase();
  const name = String(attributes.name || attributes.preferred_username ||
    email.split("@")[0] || "My workspace").slice(0, 100);
  return {
    PK: `OWNER#${tenantId}`,
    SK: "WORKSPACE#profile",
    tenantId,
    ownerSub: tenantId,
    name,
    ownerEmail: email,
    status: "active",
    createdAt: timestamp,
    onboardingStatus: "trial_active",
    entityType: "WORKSPACE"
  };
}

async function handler(event) {
  const triggerSource = String(event?.triggerSource || "");
  if (!triggerSource.startsWith("PostConfirmation")) {
    return event;
  }

  const tenantId = String(event?.request?.userAttributes?.sub || "");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) {
    console.error("Cognito post-confirmation trigger received an invalid subject");
    return event;
  }

  const tableName = process.env.JOY_INBOX_TABLE;
  if (!tableName) {
    console.error("Cognito post-confirmation trigger is missing JOY_INBOX_TABLE");
    return event;
  }

  const document = buildWorkspaceRecord(event);

  const documentClient = createDocumentClient(process.env.AWS_REGION || "ap-south-1");
  try {
    await documentClient.send(new PutCommand({
      TableName: tableName,
      Item: document,
      ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)"
    }));
  } catch (error) {
    if (error?.name !== "ConditionalCheckFailedException") {
      throw error;
    }
  }

  console.info("Cognito post-confirmation workspace initialization completed", {
    tenantId,
    triggerSource
  });
  return event;
}

module.exports = { handler, createDocumentClient, buildWorkspaceRecord };
