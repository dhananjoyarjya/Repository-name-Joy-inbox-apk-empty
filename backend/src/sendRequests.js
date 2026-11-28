const {
  claimSendRequest: claimDynamoSendRequest,
  markSendRequestFailed
} = require("./dynamodb");

async function claimSendRequest(_legacyDb, chatId, clientMessageId, payloadHash) {
  return claimDynamoSendRequest(chatId, clientMessageId, payloadHash);
}

module.exports = {
  claimSendRequest,
  markSendRequestFailed
};
