function normalizeWorkspaceId(workspaceId) {
  if (typeof workspaceId !== "string" || !/^[a-f0-9]{32}$/.test(workspaceId)) {
    throw new Error("A valid workspace ID is required for media storage.");
  }
  return workspaceId;
}

function normalizeChatId(chatId) {
  if (typeof chatId !== "string" || !/^\+?\d{6,20}$/.test(chatId)) {
    throw new Error("A valid chat phone number is required for media storage.");
  }
  return chatId.replace(/^\+/, "");
}

function normalizeMessageId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,180}$/.test(value)) {
    throw new Error("A valid message ID is required for media storage.");
  }
  return value;
}

function workspaceMessageMediaKey(workspaceId, chatId, messageId) {
  const workspace = normalizeWorkspaceId(workspaceId);
  const chat = normalizeChatId(chatId);
  const message = normalizeMessageId(messageId);
  return \`workspaces/\${workspace}/messages/\${chat}/\${message}\`;
}

module.exports = { normalizeWorkspaceId, workspaceMessageMediaKey };
