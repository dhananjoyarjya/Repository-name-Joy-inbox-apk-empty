const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { getDb, getFirebaseAdmin } = require("../src/firebase");
const { getStorage } = require("firebase-admin/storage");
const { putMediaObject, mediaObjectExists, copyMediaObject } = require("../src/awsStorage");
const { OWNER_UID, OWNER_SUB } = require("../src/owner");

const REGION = process.env.AWS_REGION || "ap-south-1";
const TABLE_NAME = process.env.JOY_INBOX_TABLE || "JoyInboxMessages";
const PK = "OWNER#" + OWNER_SUB;
const APPLY = process.argv.includes("--apply");
const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }), {
  marshallOptions: { removeUndefinedValues: true },
});
const counts = { scanned: 0, copied: 0, alreadyPresent: 0, skipped: 0, mediaFound: 0, mediaCopied: 0, mediaMissing: 0 };

function asDate(value, fallback = new Date()) {
  if (value && typeof value.toDate === "function") return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === "number") return new Date(value < 1e12 ? value * 1000 : value);
  const parsed = value ? new Date(value) : fallback;
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

function convert(value) {
  if (value && typeof value.toDate === "function") return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(convert);
  if (value && typeof value === "object") {
    const output = {};
    for (const [key, item] of Object.entries(value)) {
      if (typeof item !== "function" && item !== undefined) output[key] = convert(item);
    }
    return output;
  }
  return value;
}

function phoneId(value) {
  const normalized = String(value || "").replace(/^\+/, "");
  return /^\d{6,20}$/.test(normalized) ? normalized : null;
}

function safeMessageId(value) {
  const normalized = String(value || "").replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, 256);
  return normalized || null;
}

async function put(item) {
  counts.scanned += 1;
  if (!APPLY) return;
  try {
    await dynamo.send(new PutCommand({
      TableName: TABLE_NAME,
      Item: item,
      ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
    }));
    counts.copied += 1;
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") counts.alreadyPresent += 1;
    else throw error;
  }
}

async function updateMessageMediaPath(chatId, timestamp, messageId, mediaStoragePath) {
  if (!APPLY) return;
  await dynamo.send(new UpdateCommand({
    TableName: TABLE_NAME,
    Key: {
      PK,
      SK: "MESSAGE#" + chatId + "#" + timestamp.toISOString() + "#" + messageId
    },
    UpdateExpression: "SET #mediaStoragePath = :mediaStoragePath",
    ExpressionAttributeNames: { "#mediaStoragePath": "mediaStoragePath" },
    ExpressionAttributeValues: { ":mediaStoragePath": mediaStoragePath }
  }));
}

async function migrateChats(db, storageBucket) {
  const chats = await db.collection("chats").get();
  for (const chatDoc of chats.docs) {
    const id = phoneId(chatDoc.id);
    if (!id) { counts.skipped += 1; continue; }
    const chat = convert(chatDoc.data());
    await put({ ...chat, PK, SK: "CHAT#" + id, entityType: "CHAT", chatId: id });

    const messages = await chatDoc.ref.collection("messages").get();
    for (const messageDoc of messages.docs) {
      const message = convert(messageDoc.data());
      const messageId = safeMessageId(message.messageId || messageDoc.id);
      if (!messageId) { counts.skipped += 1; continue; }
      const timestamp = asDate(message.timestamp, messageDoc.createTime?.toDate?.() || new Date());
      let mediaStoragePath = message.mediaStoragePath;
      if (typeof mediaStoragePath === "string" && /^messages\/\d{6,20}\/[A-Za-z0-9_-]{1,180}$/.test(mediaStoragePath)) {
        const mediaMessageId = String(message.messageId || messageDoc.id).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 180);
        const destinationKey = `tenants/${OWNER_SUB}/messages/${id}/${mediaMessageId}`;
        const legacyFile = storageBucket.file(mediaStoragePath);
        const [firebaseObjectExists] = await legacyFile.exists();
        if (firebaseObjectExists) counts.mediaFound += 1;
        if (APPLY) {
          if (await mediaObjectExists(destinationKey)) {
            mediaStoragePath = destinationKey;
            counts.alreadyPresent += 1;
          } else if (await mediaObjectExists(mediaStoragePath)) {
            await copyMediaObject(mediaStoragePath, destinationKey);
            mediaStoragePath = destinationKey;
            counts.mediaCopied += 1;
          } else if (firebaseObjectExists) {
            const [[buffer], [metadata]] = await Promise.all([legacyFile.download(), legacyFile.getMetadata()]);
            await putMediaObject({
              key: destinationKey,
              buffer,
              contentType: metadata.contentType || message.mediaMimeType || "application/octet-stream",
              filename: metadata.metadata?.originalName || message.mediaFilename || "attachment",
            });
            mediaStoragePath = destinationKey;
            counts.mediaCopied += 1;
          } else {
            counts.mediaMissing += 1;
          }
        }
      }
      await put({
        ...message,
        ...(mediaStoragePath !== message.mediaStoragePath ? { mediaStoragePath } : {}),
        PK,
        SK: "MESSAGE#" + id + "#" + timestamp.toISOString() + "#" + messageId,
        entityType: "MESSAGE",
        chatId: id,
        messageId,
        timestamp: timestamp.toISOString(),
      });
      if (mediaStoragePath !== message.mediaStoragePath) await updateMessageMediaPath(id, timestamp, messageId, mediaStoragePath);
    }

    const requests = await chatDoc.ref.collection("sendRequests").get();
    for (const requestDoc of requests.docs) {
      if (!/^[0-9a-f-]{36}$/i.test(requestDoc.id)) { counts.skipped += 1; continue; }
      const request = convert(requestDoc.data());
      await put({
        ...request,
        PK,
        SK: "SEND#" + id + "#" + requestDoc.id,
        entityType: "SEND_REQUEST",
        chatId: id,
        clientMessageId: requestDoc.id,
      });
    }
  }
}

async function migrateUserSubcollection(db, name, entityType, idFromDoc) {
  const userRef = db.collection("users").doc(OWNER_UID);
  const snapshot = await userRef.collection(name).get();
  for (const doc of snapshot.docs) {
    const id = idFromDoc(doc);
    if (!id || !/^[A-Za-z0-9._:+-]{1,180}$/.test(id)) { counts.skipped += 1; continue; }
    await put({ ...convert(doc.data()), PK, SK: entityType + "#" + id, entityType, id });
  }
}

async function migrateGreetingSettings(db) {
  const snapshot = await db.collection("users").doc(OWNER_UID).collection("settings").doc("greeting").get();
  if (snapshot.exists) await put({ ...convert(snapshot.data()), PK, SK: "SETTING#greeting", entityType: "SETTING" });
}

async function migrateDevices(db) {
  const devices = await db.collection("fcmTokens").doc(OWNER_UID).collection("devices").get();
  for (const device of devices.docs) {
    await put({ ...convert(device.data()), PK, SK: "DEVICE#" + device.id, entityType: "DEVICE", id: device.id });
  }
}

async function migrateDeletedChats(db) {
  for (const collectionName of ["deletedChats"]) {
    const snapshot = await db.collection(collectionName).get();
    for (const doc of snapshot.docs) {
      const id = phoneId(doc.id);
      if (!id) { counts.skipped += 1; continue; }
      await put({ ...convert(doc.data()), PK, SK: "DELETED#" + id, entityType: "DELETED_CHAT" });
    }
  }
}

async function main() {
  if (PK === "OWNER#" + OWNER_UID) throw new Error("The source and target owner IDs must differ.");
  getFirebaseAdmin();
  const bucketName = process.env.LEGACY_FIREBASE_STORAGE_BUCKET;
  if (!bucketName) throw new Error("LEGACY_FIREBASE_STORAGE_BUCKET is required to migrate legacy media.");
  const storageBucket = getStorage().bucket(bucketName);
  const db = getDb();
  await migrateChats(db, storageBucket);
  await migrateUserSubcollection(db, "contacts", "CONTACT", (doc) => doc.id);
  await migrateUserSubcollection(db, "quickReplies", "QUICK_REPLY", (doc) => doc.id);
  await migrateGreetingSettings(db);
  await migrateDevices(db);
  await migrateDeletedChats(db);
  console.log(JSON.stringify({
    mode: APPLY ? "APPLY" : "DRY_RUN",
    sourceFirebaseUid: OWNER_UID,
    targetCognitoSub: OWNER_SUB,
    table: TABLE_NAME,
    ...counts,
    sourceFirestoreDataRetained: true,
  }, null, 2));
}

main().catch((error) => {
  console.error("Firestore to DynamoDB migration failed:", error);
  process.exitCode = 1;
});
