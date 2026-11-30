const OWNER_SUB = process.env.COGNITO_OWNER_SUB || "9113ad9a-50b1-703d-cbda-b97bfafa3eaf";

function isLegacyOwnerWorkspace(tenantId) {
  return tenantId === (process.env.COGNITO_OWNER_SUB || OWNER_SUB);
}

module.exports = {
  // Legacy Firebase UID is retained only as the source partition for the one-time data migration.
  OWNER_UID: "Vy49nGnw74gR5SFHmjN0DOQ2QFE3",
  // Canonical AWS partition owner: Cognito sub.
  OWNER_SUB,
  isLegacyOwnerWorkspace
};
