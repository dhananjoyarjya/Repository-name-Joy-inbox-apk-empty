const { CognitoJwtVerifier } = require("aws-jwt-verify");
const { getHeader } = require("./security");

let verifier;

function getVerifier() {
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  // Accept the documented variable and the earlier APP_CLIENT_ID spelling
  // so existing Lambda configuration does not break during migration.
  const clientId =
    process.env.COGNITO_CLIENT_ID ||
    process.env.COGNITO_APP_CLIENT_ID;

  if (!userPoolId || !clientId) {
    const error = new Error("Cognito user pool and app client are not configured.");
    error.statusCode = 503;
    throw error;
  }
  if (!verifier) {
    verifier = CognitoJwtVerifier.create({ userPoolId, tokenUse: "access", clientId });
  }
  return verifier;
}

async function authenticateUser(event) {
  const authorization = getHeader(event, "authorization");
  if (!authorization || !authorization.startsWith("Bearer ")) {
    const error = new Error("Authentication required.");
    error.statusCode = 401;
    throw error;
  }
  const token = authorization.slice(7).trim();
  if (!token) {
    const error = new Error("Cognito access token is missing.");
    error.statusCode = 401;
    throw error;
  }

  let claims;
  try {
    claims = await getVerifier().verify(token);
  } catch {
    const error = new Error("Cognito access token is invalid or expired.");
    error.statusCode = 401;
    throw error;
  }

  const ownerSub = process.env.COGNITO_OWNER_SUB;
  const groups = Array.isArray(claims["cognito:groups"]) ? claims["cognito:groups"] : [];
  const isOwner = Boolean(ownerSub && claims.sub === ownerSub) || groups.includes("JoyInboxOwners");
  const isCustomer = groups.includes("JoyInboxCustomers");

  if (isOwner && isCustomer) {
    const error = new Error("Account has conflicting Joy Inbox roles.");
    error.statusCode = 403;
    throw error;
  }
  if (!isOwner && !isCustomer) {
    const error = new Error("Account does not have a Joy Inbox role.");
    error.statusCode = 403;
    throw error;
  }

  return {
    uid: claims.sub,
    sub: claims.sub,
    role: isOwner ? "owner" : "customer",
    claims
  };
}

async function authenticateOwner(event) {
  const user = await authenticateUser(event);
  if (user.role !== "owner") {
    const error = new Error("Owner access is required.");
    error.statusCode = 403;
    throw error;
  }
  return user;
}

async function authenticateCustomer(event) {
  const user = await authenticateUser(event);
  if (user.role !== "customer") {
    const error = new Error("Customer access is required.");
    error.statusCode = 403;
    throw error;
  }
  return user;
}

module.exports = { authenticateUser, authenticateOwner, authenticateCustomer };
