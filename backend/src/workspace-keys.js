function normalizeWorkspaceId(workspaceId) {
  if (typeof workspaceId !== "string" || !/^[a-f0-9]{32}$/.test(workspaceId)) {
    throw new Error("A valid workspace ID is required.");
  }
  return workspaceId;
}

function normalizeChatId(chatId) {
  if (typeof chatId !== "string" || !/^\\+?\\d{6,20}$/.test(chatId)) {
    throw new Error("A valid chat ID is required.");
  }
  return chatId.replace(/^\\+/, "");
}

function workspaceChatKey(workspaceId, chatId) {
  const workspace = normalizeWorkspaceId(workspaceId);
  const phone = normalizeChatId(chatId);
  return {
    PK: `WORKSPACE#${workspace}#CHAT#${phone}`,
    SK: "META"
  };
}

function workspaceMessageKey(workspaceId, chatId, timestamp, messageId) {
  const chat = workspaceChatKey(workspaceId, chatId);
  if (!(timestamp instanceof Date) || Number.isNaN(timestamp.getTime())) {
    throw new Error("A valid message timestamp is required.");
  }
  if (typeof messageId !== "string" || !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) {
    throw new Error("A valid message ID is required.");
  }
  return {
    PK: chat.PK,
    SK: `MESSAGE#${timestamp.toISOString()}#${messageId}`
  };
}

function workspaceOwnerIndexKey(workspaceId, chatId) {
  const workspace = normalizeWorkspaceId(workspaceId);
  const phone = normalizeChatId(chatId);
  return {
    PK: `WORKSPACE#${workspace}#CHATS`,
    SK: `CHAT#${phone}`
  };
}

module.exports = {
  normalizeWorkspaceId,
  normalizeChatId,
  workspaceChatKey,
  workspaceMessageKey,
  workspaceOwnerIndexKey
};
