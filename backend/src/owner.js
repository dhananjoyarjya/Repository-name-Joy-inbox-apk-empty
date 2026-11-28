module.exports = {
  // Cognito user sub is supplied at deploy time; never reuse a Firebase UID.
  OWNER_UID: process.env.COGNITO_OWNER_SUB || "owner"
};
