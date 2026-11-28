const { CognitoJwtVerifier } = require("aws-jwt-verify");
const { getHeader } = require("./security");

let verifier;

function getVerifier() {
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  const clientId = process.env.COGNITO_APP_CLIENT_ID;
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

async function authenticateOwner(event) {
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
  if (!ownerSub) {
    const error = new Error("COGNITO_OWNER_SUB is not configured.");
    error.statusCode = 503;
    throw error;
  }
  if (claims.sub !== ownerSub) {
    const error = new Error("You are not authorized.");
    error.statusCode = 403;
    throw error;
  }
  return { uid: claims.sub, sub: claims.sub, claims };
}

module.exports = { authenticateOwner };
