const crypto = require("node:crypto");
const {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  TransactWriteCommand
} = require("@aws-sdk/lib-dynamodb");
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");

let client;

function getClient() {
  if (!client) {
    const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1";
    client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
      marshallOptions: { removeUndefinedValues: true }
    });
  }
  return client;
}

function getTableName() {
  const name = process.env.DYNAMODB_TABLE || "JoyInboxMessages";
  if (!/^[A-Za-z0-9_.-]{3,255}$/.test(name)) throw new Error("DYNAMODB_TABLE is invalid.");
  return name;
}

function normalizeUserSub(sub) {
  if (typeof sub !== "string" || !/^[A-Za-z0-9-]{8,128}$/.test(sub)) {
    throw new Error("A valid Cognito user sub is required.");
  }
  return sub;
}

function createTrialSubscription(now = new Date()) {
  const startedAt = now.toISOString();
  const endsAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  return {
    status: "trialing",
    planId: "trial",
    trialStartedAt: startedAt,
    trialEndsAt: endsAt,
    currentPeriodEndsAt: endsAt
  };
}

function getSubscriptionStatus(subscription, now = new Date()) {
  if (!subscription || typeof subscription !== "object") return "inactive";
  if (subscription.status === "active" || subscription.status === "past_due" || subscription.status === "canceled") {
    return subscription.status;
  }
  if (subscription.status !== "trialing" || typeof subscription.trialEndsAt !== "string") return "inactive";
  const end = Date.parse(subscription.trialEndsAt);
  if (!Number.isFinite(end)) return "inactive";
  return now.getTime() < end ? "trialing" : "expired";
}

function isSubscriptionEntitled(subscription, now = new Date()) {
  return ["trialing", "active"].includes(getSubscriptionStatus(subscription, now));
}

function workspaceIdForUser(sub) {
  const normalized = normalizeUserSub(sub);
  return crypto.createHash("sha256").update(`joy-inbox-customer:${normalized}`).digest("hex").slice(0, 32);
}

function workspaceKey(workspaceId) {
  if (typeof workspaceId !== "string" || !/^[a-f0-9]{32}$/.test(workspaceId)) {
    throw new Error("A valid workspace ID is required.");
  }
  return { PK: `WORKSPACE#${workspaceId}`, SK: "PROFILE" };
}

function membershipKey(sub, workspaceId) {
  return {
    PK: `USER#${normalizeUserSub(sub)}`,
    SK: `WORKSPACE#${workspaceKey(workspaceId).PK.slice("WORKSPACE#".length)}`
  };
}

async function getWorkspaceForUser(sub) {
  const workspaceId = workspaceIdForUser(sub);
  const result = await getClient().send(new GetCommand({
    TableName: getTableName(),
    Key: membershipKey(sub, workspaceId),
    ConsistentRead: true
  }));
  if (!result.Item || result.Item.status !== "active" || result.Item.userSub !== sub) return null;
  const workspaceResult = await getClient().send(new GetCommand({
    TableName: getTableName(),
    Key: workspaceKey(workspaceId),
    ConsistentRead: true
  }));
  const workspace = workspaceResult.Item;
  if (!workspace || workspace.status !== "active" || workspace.ownerSub !== sub) return null;
  return {
    workspaceId,
    role: result.Item.role,
    status: workspace.status,
    email: workspace.ownerEmail,
    subscription: workspace.subscription || null
  };
}

async function provisionCustomerWorkspace(event) {
  if (!event || event.triggerSource !== "PostConfirmation_ConfirmSignUp") return event;
  const sub = normalizeUserSub(event.request?.userAttributes?.sub);
  const email = String(event.request?.userAttributes?.email || "").trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("A verified customer email is required to provision a workspace.");
  }

  const workspaceId = workspaceIdForUser(sub);
  const now = new Date().toISOString();
  const workspace = {
    ...workspaceKey(workspaceId),
    entityType: "WORKSPACE",
    workspaceId,
    ownerSub: sub,
    ownerEmail: email,
    status: "active",
    subscription: createTrialSubscription(new Date(now)),
    createdAt: now,
    updatedAt: now
  };
  const membership = {
    ...membershipKey(sub, workspaceId),
    entityType: "WORKSPACE_MEMBERSHIP",
    workspaceId,
    userSub: sub,
    role: "workspace_owner",
    status: "active",
    createdAt: now
  };

  try {
    await getClient().send(new TransactWriteCommand({
      TransactItems: [
        {
          Put: {
            TableName: getTableName(),
            Item: workspace,
            ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)"
          }
        },
        {
          Put: {
            TableName: getTableName(),
            Item: membership,
            ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)"
          }
        }
      ]
    }));
  } catch (error) {
    if (error.name !== "TransactionCanceledException") throw error;
    const existing = await getClient().send(new GetCommand({
      TableName: getTableName(),
      Key: membershipKey(sub, workspaceId),
      ConsistentRead: true
    }));
    if (existing.Item?.workspaceId !== workspaceId || existing.Item?.userSub !== sub) throw error;
  }

  return event;
}

module.exports = {
  normalizeUserSub,
  workspaceIdForUser,
  createTrialSubscription,
  getSubscriptionStatus,
  isSubscriptionEntitled,
  workspaceKey,
  membershipKey,
  getWorkspaceForUser,
  provisionCustomerWorkspace
};
