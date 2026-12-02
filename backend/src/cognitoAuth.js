"use strict";

const { CognitoJwtVerifier } = require("aws-jwt-verify");
const { getNamedRecord, saveNamedRecord } = require("./awsRepository");
const { OWNER_SUB } = require("./owner");
const { startTrial } = require("./subscription");

let verifier;

function getCognitoVerifier() {
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  const clientId = process.env.COGNITO_APP_CLIENT_ID;
  const region = process.env.AWS_REGION || "ap-south-1";

  if (!userPoolId || !clientId) {
    throw new Error("Cognito User Pool ID and App Client ID must be configured.");
  }

  if (!verifier) {
    verifier = CognitoJwtVerifier.create({
      userPoolId,
      tokenUse: "id",
      clientId,
      region
    });
  }

  return verifier;
}

async function verifyCognitoIdToken(token) {
  if (typeof token !== "string" || !token.trim()) {
    throw new Error("Cognito ID token is required.");
  }
  return getCognitoVerifier().verify(token.trim());
}

async function ensureCustomerWorkspace(claims) {
  const tenantId = claims.sub;
  const existing = await getNamedRecord(tenantId, "WORKSPACE", "profile");
  if (existing) {
    await ensureAutomaticTrial(tenantId, claims);
    return existing;
  }

  const email = String(claims.email || "").trim().toLowerCase();
  const workspace = {
    tenantId,
    ownerSub: tenantId,
    name: String(claims.name || claims.preferred_username || email.split("@")[0] || "My workspace").slice(0, 100),
    ownerEmail: email,
    status: "active",
    createdAt: new Date().toISOString(),
    onboardingStatus: "trial_active"
  };
  try {
    await saveNamedRecord(tenantId, "WORKSPACE", "profile", workspace, { createOnly: true });
  } catch (error) {
    if (error.statusCode !== 409) throw error;
  }
  await ensureAutomaticTrial(tenantId, claims);
  return (await getNamedRecord(tenantId, "WORKSPACE", "profile")) || workspace;
}

async function ensureAutomaticTrial(tenantId, claims) {
  const existing = await getNamedRecord(tenantId, "SUBSCRIPTION", "current");
  if (existing) return existing;
  try {
    return await startTrial(tenantId, "lite", {
      email: String(claims.email || "").trim().toLowerCase()
    });
  } catch (error) {
    if (error.code === "TRIAL_ALREADY_USED") return getNamedRecord(tenantId, "SUBSCRIPTION", "current");
    throw error;
  }
}

async function assertCognitoOwner(claims) {
  const ownerSub = process.env.COGNITO_OWNER_SUB || OWNER_SUB;
  if (claims.sub === ownerSub) {
    return { ...claims, uid: ownerSub, tenantId: ownerSub, role: "owner", isPlatformOwner: true, subscriptionEnforced: false };
  }

  const member = await getNamedRecord(ownerSub, "TEAM_MEMBER", claims.sub);
  if (member) {
    const email = String(claims.email || "").trim().toLowerCase();
    if (member.status !== "active" || !email || String(member.email || "").trim().toLowerCase() !== email) {
      const error = new Error("This team membership is inactive or does not match the signed-in account.");
      error.statusCode = 403;
      throw error;
    }
    return { ...claims, uid: ownerSub, tenantId: ownerSub, role: member.role === "admin" ? "admin" : "agent", isPlatformOwner: false, subscriptionEnforced: false };
  }

  const email = String(claims.email || "").trim().toLowerCase();
  const verified = claims.email_verified === true || claims.email_verified === "true";
  if (!claims.sub || !email || !verified) {
    const error = new Error("A verified email address is required to create a Joy Inbox workspace.");
    error.statusCode = 403;
    throw error;
  }

  await ensureCustomerWorkspace(claims);
  return {
    ...claims,
    uid: claims.sub,
    tenantId: claims.sub,
    role: "owner",
    isPlatformOwner: false,
    subscriptionEnforced: true
  };
}

module.exports = { verifyCognitoIdToken, assertCognitoOwner, ensureCustomerWorkspace };
