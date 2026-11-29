function normalizeWorkspaceId(workspaceId) {
  if (typeof workspaceId !== "string" || !/^[a-f0-9]{32}$/.test(workspaceId)) {
    throw new Error("A valid workspace ID is required for media storage.");
  }
  return workspaceId;
}

function normalizeMediaId(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,180}$/.test(value)) {
    throw new Error(`A valid ${label} is required for media storage.`);
  }
  return value;
}

function workspaceMessageMediaKey(workspaceId, chatId, messageId) {
  const workspace = normalizeWorkspaceId(workspaceId);
  const chat = normalizeMediaId(chatId, "chat ID").replace(/^\+/, "");
  const message = normalizeMediaId(messageId, "message ID");
  if (!/^\d{6,20}$/.test(chat)) {
    throw new Error("A valid chat phone number is required for media storage.");
  }
  return `workspaces/${workspace}/messages/${chat}/${message}`;
}

module.exports = {
  normalizeWorkspaceId,
  workspaceMessageMediaKey
};
