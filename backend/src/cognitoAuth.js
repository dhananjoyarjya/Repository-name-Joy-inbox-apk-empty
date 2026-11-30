const { CognitoJwtVerifier } = require("aws-jwt-verify");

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

function assertCognitoOwner(claims) {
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
  return claims;
}

module.exports = { verifyCognitoIdToken, assertCognitoOwner };
