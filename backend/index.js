const { handler: apiHandler } = require("./src/index");
const { handler: cognitoPostConfirmationHandler } = require("./src/cognito-trigger");

// Keep the existing API entry point while routing Cognito post-confirmation
// events through the customer-group and workspace provisioning handler.
exports.handler = async (event, context) => {
  if (event?.triggerSource === "PostConfirmation_ConfirmSignUp") {
    return cognitoPostConfirmationHandler(event, context);
  }
  return apiHandler(event, context);
};
