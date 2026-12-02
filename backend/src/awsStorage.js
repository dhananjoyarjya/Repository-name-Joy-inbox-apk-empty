const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  DeleteCommand,
  UpdateCommand,
} = require("@aws-sdk/lib-dynamodb");
const {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  CopyObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  GetObjectTaggingCommand,
  PutObjectTaggingCommand,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const REGION = process.env.AWS_REGION || "ap-south-1";
const TABLE_NAME = process.env.JOY_INBOX_TABLE || "JoyInboxMessages";
const MEDIA_BUCKET = process.env.JOY_INBOX_MEDIA_BUCKET || "joy-inbox-business-media-2026";

const documentClient = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: REGION }),
  { marshallOptions: { removeUndefinedValues: true } }
);
const s3Client = new S3Client({ region: REGION });

function assertKey(PK, SK) {
  if (typeof PK !== "string" || !PK || typeof SK !== "string" || !SK) {
    throw new TypeError("Both DynamoDB PK and SK are required.");
  }
}

async function getRecord(PK, SK) {
  assertKey(PK, SK);
  const result = await documentClient.send(new GetCommand({
    TableName: TABLE_NAME,
    Key: { PK, SK },
    ConsistentRead: true,
  }));
  return result.Item || null;
}

async function putRecord(item, options = {}) {
  if (!item || typeof item !== "object") throw new TypeError("A record is required.");
  assertKey(item.PK, item.SK);
  await documentClient.send(new PutCommand({
    TableName: TABLE_NAME,
    Item: { ...item, updatedAt: new Date().toISOString() },
    ...(options.condition ? { ConditionExpression: options.condition } : {}),
  }));
  return item;
}

async function createRecordIfAbsent(item) {
  if (!item || typeof item !== "object") throw new TypeError("A record is required.");
  assertKey(item.PK, item.SK);
  try {
    await documentClient.send(new PutCommand({
      TableName: TABLE_NAME,
      Item: { ...item, updatedAt: new Date().toISOString() },
      ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
    }));
    return true;
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") return false;
    throw error;
  }
}

async function updateRecord(PK, SK, fields) {
  assertKey(PK, SK);
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new TypeError("Update fields are required.");
  const entries = Object.entries({ ...fields, updatedAt: new Date().toISOString() });
  if (!entries.length) return;
  const names = {};
  const values = {};
  const sets = entries.map(([key, value], index) => { names["#f" + index] = key; values[":v" + index] = value; return "#f" + index + " = :v" + index; });
  await documentClient.send(new UpdateCommand({
    TableName: TABLE_NAME,
    Key: { PK, SK },
    UpdateExpression: "SET " + sets.join(", "),
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  }));
}


async function incrementCounterIfBelow(PK, SK, limit) {
  assertKey(PK, SK);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError("A positive counter limit is required.");
  try {
    const result = await documentClient.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK, SK },
      UpdateExpression: "SET #count = if_not_exists(#count, :zero) + :one, #entityType = :entityType, #updatedAt = :now",
      ConditionExpression: "attribute_not_exists(#count) OR #count < :limit",
      ExpressionAttributeNames: { "#count": "count", "#entityType": "entityType", "#updatedAt": "updatedAt" },
      ExpressionAttributeValues: { ":zero": 0, ":one": 1, ":limit": limit, ":entityType": "USAGE", ":now": new Date().toISOString() },
      ReturnValues: "UPDATED_NEW"
    }));
    return Number(result.Attributes?.count || 0);
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") {
      const quotaError = new Error("Your message quota is exhausted. Upgrade your plan to continue sending.");
      quotaError.statusCode = 402;
      quotaError.code = "MESSAGE_QUOTA_EXCEEDED";
      quotaError.retryable = false;
      throw quotaError;
    }
    throw error;
  }
}

async function decrementCounter(PK, SK) {
  assertKey(PK, SK);
  try {
    await documentClient.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK, SK },
      UpdateExpression: "SET #count = #count - :one, #updatedAt = :now",
      ConditionExpression: "attribute_exists(#count) AND #count > :zero",
      ExpressionAttributeNames: { "#count": "count", "#updatedAt": "updatedAt" },
      ExpressionAttributeValues: { ":one": 1, ":zero": 0, ":now": new Date().toISOString() }
    }));
    return true;
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") return false;
    throw error;
  }
}

async function queryPartition(PK, options = {}) {
  if (typeof PK !== "string" || !PK) throw new TypeError("A partition key is required.");
  const result = await documentClient.send(new QueryCommand({
    TableName: TABLE_NAME,
    KeyConditionExpression: options.sortKeyPrefix
      ? "PK = :pk AND begins_with(SK, :prefix)"
      : "PK = :pk",
    ExpressionAttributeValues: options.sortKeyPrefix
      ? { ":pk": PK, ":prefix": options.sortKeyPrefix }
      : { ":pk": PK },
    ScanIndexForward: options.ascending === true,
    ...(Number.isInteger(options.limit) && options.limit > 0
      ? { Limit: Math.min(options.limit, 100) }
      : {}),
    ...(options.exclusiveStartKey ? { ExclusiveStartKey: options.exclusiveStartKey } : {}),
  }));
  return {
    items: result.Items || [],
    lastEvaluatedKey: result.LastEvaluatedKey || null,
  };
}

async function deleteRecord(PK, SK) {
  assertKey(PK, SK);
  await documentClient.send(new DeleteCommand({
    TableName: TABLE_NAME,
    Key: { PK, SK },
  }));
}

async function scanRecords(filterExpression, expressionAttributeNames, expressionAttributeValues, limit = 100, exclusiveStartKey) {
  const result = await documentClient.send(new ScanCommand({
    TableName: TABLE_NAME,
    FilterExpression: filterExpression,
    ExpressionAttributeNames,
    ExpressionAttributeValues,
    Limit: Math.min(limit, 100),
    ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {})
  }));
  return { items: result.Items || [], lastEvaluatedKey: result.LastEvaluatedKey || null };
}

async function createMessageMediaDownloadUrl(key) {
  if (typeof key !== "string" || !/^(?:messages|tenants\/[A-Za-z0-9_-]{1,128}\/messages)\/\d{6,20}\/[A-Za-z0-9_-]{1,180}$/.test(key)) throw new Error("Media reference is invalid.");
  const command = new GetObjectCommand({ Bucket: MEDIA_BUCKET, Key: key });
  return { downloadUrl: await getSignedUrl(s3Client, command, { expiresIn: 300 }), expiresIn: 300 };
}

async function putMediaObject({ key, buffer, contentType, filename, retentionDays }) {
  if (typeof key !== "string" || !/^(?:messages|tenants\/[A-Za-z0-9_-]{1,128}\/messages)\/\d{6,20}\/[A-Za-z0-9_-]{1,180}$/.test(key) || !Buffer.isBuffer(buffer) || !buffer.length) throw new TypeError("A valid media object is required.");
  if (![90, 180, 365].includes(retentionDays)) throw new TypeError("A supported media retention duration is required.");
  await s3Client.send(new PutObjectCommand({
    Bucket: MEDIA_BUCKET,
    Key: key,
    Body: buffer,
    ContentType: contentType,
    Metadata: { originalname: String(filename || "").slice(0, 180) },
    Tagging: "retention-days=" + retentionDays
  }));
  return { storagePath: key, mimeType: contentType, size: buffer.length };
}

async function putMediaObjectIfAbsent({ key, buffer, contentType, filename, retentionDays }) {
  if (typeof key !== "string" || !/^(?:messages|tenants\/[A-Za-z0-9_-]{1,128}\/messages)\/\d{6,20}\/[A-Za-z0-9_-]{1,180}$/.test(key) || !Buffer.isBuffer(buffer) || !buffer.length) throw new TypeError("A valid media object is required.");
  if (![90, 180, 365].includes(retentionDays)) throw new TypeError("A supported media retention duration is required.");
  try {
    await s3Client.send(new PutObjectCommand({
      Bucket: MEDIA_BUCKET,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      Metadata: { originalname: String(filename || "").slice(0, 180) },
      Tagging: "retention-days=" + retentionDays,
      IfNoneMatch: "*"
    }));
    return { storagePath: key, mimeType: contentType, size: buffer.length, created: true };
  } catch (error) {
    if (error?.$metadata?.httpStatusCode === 412 || error?.name === "PreconditionFailed") {
      return { storagePath: key, mimeType: contentType, size: buffer.length, created: false };
    }
    throw error;
  }
}

async function deleteMediaObject(key) {
  if (typeof key !== "string" || !/^(?:messages|tenants\/[A-Za-z0-9_-]{1,128}\/messages)\/\d{6,20}\/[A-Za-z0-9_-]{1,180}$/.test(key)) return;
  await s3Client.send(new DeleteObjectCommand({ Bucket: MEDIA_BUCKET, Key: key }));
}

async function setMediaRetentionTag(key, retentionDays) {
  if (typeof key !== "string" || !/^(?:messages|tenants\/[A-Za-z0-9_-]{1,128}\/messages)\/\d{6,20}\/[A-Za-z0-9_-]{1,180}$/.test(key) || ![90, 180, 365].includes(retentionDays)) {
    throw new TypeError("A valid media key and retention duration are required.");
  }
  const existing = await s3Client.send(new GetObjectTaggingCommand({ Bucket: MEDIA_BUCKET, Key: key }));
  const tags = (existing.TagSet || []).filter((tag) => tag.Key !== "retention-days");
  tags.push({ Key: "retention-days", Value: String(retentionDays) });
  await s3Client.send(new PutObjectTaggingCommand({
    Bucket: MEDIA_BUCKET,
    Key: key,
    Tagging: { TagSet: tags }
  }));
}

async function mediaObjectExists(key) {
  if (typeof key !== "string" || !/^(?:messages|tenants\/[A-Za-z0-9_-]{1,128}\/messages)\/\d{6,20}\/[A-Za-z0-9_-]{1,180}$/.test(key)) {
    throw new TypeError("A valid media object key is required.");
  }
  try {
    await s3Client.send(new HeadObjectCommand({ Bucket: MEDIA_BUCKET, Key: key }));
    return true;
  } catch (error) {
    if (error.name === "NotFound" || error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) return false;
    throw error;
  }
}

async function copyMediaObject(sourceKey, destinationKey) {
  const validKey = /^(?:messages|tenants\/[A-Za-z0-9_-]{1,128}\/messages)\/\d{6,20}\/[A-Za-z0-9_-]{1,180}$/;
  if (typeof sourceKey !== "string" || !validKey.test(sourceKey) ||
      typeof destinationKey !== "string" || !validKey.test(destinationKey) ||
      sourceKey === destinationKey) {
    throw new TypeError("Valid, distinct media object keys are required.");
  }
  const copySource = `${MEDIA_BUCKET}/${sourceKey.split("/").map(encodeURIComponent).join("/")}`;
  await s3Client.send(new CopyObjectCommand({
    Bucket: MEDIA_BUCKET,
    Key: destinationKey,
    CopySource: copySource,
    MetadataDirective: "COPY"
  }));
}

module.exports = {
  getRecord,
  putRecord,
  createRecordIfAbsent,
  updateRecord,
  incrementCounterIfBelow,
  decrementCounter,
  queryPartition,
  deleteRecord,
  scanRecords,
  createMessageMediaDownloadUrl,
  putMediaObject,
  putMediaObjectIfAbsent,
  deleteMediaObject,
  setMediaRetentionTag,
  mediaObjectExists,
  copyMediaObject
};
