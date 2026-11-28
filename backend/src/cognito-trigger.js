const { provisionCustomerWorkspace } = require("./workspaces");

// Configure this function as the Cognito User Pool Post confirmation trigger.
// It provisions a workspace only after a customer confirms self-registration.
exports.handler = async (event) => provisionCustomerWorkspace(event);
