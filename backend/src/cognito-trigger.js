const {
  CognitoIdentityProviderClient,
  AdminListGroupsForUserCommand,
  AdminAddUserToGroupCommand
} = require("@aws-sdk/client-cognito-identity-provider");
const { provisionCustomerWorkspace } = require("./workspaces");

let cognitoClient;

function getCognitoClient() {
  if (!cognitoClient) {
    cognitoClient = new CognitoIdentityProviderClient({
      region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1"
    });
  }
  return cognitoClient;
}

function getUserPoolId(event) {
  const userPoolId = event?.userPoolId || process.env.COGNITO_USER_POOL_ID;
  if (typeof userPoolId !== "string" || !/^[a-z]{2}-[a-z]+-\\d_[A-Za-z0-9-]+$/.test(userPoolId)) {
    throw new Error("A valid Cognito user pool ID is required by the post-confirmation trigger.");
  }
  return userPoolId;
}

async function ensureCustomerGroup(event) {
  const userPoolId = getUserPoolId(event);
  const username = event?.userName;
  if (typeof username !== "string" || !username.trim()) {
    throw new Error("Cognito username is missing from the post-confirmation event.");
  }
  const groupName = process.env.COGNITO_CUSTOMER_GROUP || "JoyInboxCustomers";
  if (!/^[A-Za-z0-9_+=,.@-]{1,128}$/.test(groupName)) {
    throw new Error("COGNITO_CUSTOMER_GROUP is invalid.");
  }

  const client = getCognitoClient();
  const result = await client.send(new AdminListGroupsForUserCommand({
    UserPoolId: userPoolId,
    Username: username
  }));
  const groups = Array.isArray(result.Groups) ? result.Groups : [];

  // Never silently convert an existing platform owner into a customer.
  if (groups.some((group) => group.GroupName === "JoyInboxOwners")) {
    return { assigned: false, reason: "owner-account" };
  }
  if (!groups.some((group) => group.GroupName === groupName)) {
    await client.send(new AdminAddUserToGroupCommand({
      UserPoolId: userPoolId,
      Username: username,
      GroupName: groupName
    }));
  }
  return { assigned: true, groupName };
}

// Attach to the Cognito User Pool Post confirmation trigger.
// Only confirmed self-signups are provisioned; other confirmation events pass through.
exports.handler = async (event) => {
  if (!event || event.triggerSource !== "PostConfirmation_ConfirmSignUp") return event;
  await ensureCustomerGroup(event);
  await provisionCustomerWorkspace(event);
  return event;
};

exports.ensureCustomerGroup = ensureCustomerGroup;
