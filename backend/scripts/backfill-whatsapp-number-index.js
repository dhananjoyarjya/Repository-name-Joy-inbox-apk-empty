#!/usr/bin/env node
"use strict";

// One-time backfill for existing WhatsApp registry records.
// Safe by default: without --apply this script only reports what it would do.
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient,
  ScanCommand,
  PutCommand,
  GetCommand
} = require("@aws-sdk/lib-dynamodb");

function buildIndexItem(record) {
  if (!record || record.entityType !== "WHATSAPP_NUMBER") return null;
  if (typeof record.phoneNumberId !== "string" || !/^\\d{5,32}$/.test(record.phoneNumberId)) {
    throw new Error("Registry record has an invalid phoneNumberId.");
  }
  if (typeof record.workspaceId !== "string" || !/^[a-f0-9]{32}$/.test(record.workspaceId)) {
    throw new Error("Registry record has an invalid workspaceId; refusing to migrate it.");
  }
  if (!["active", "disabled", "pending"].includes(record.status)) {
    throw new Error("Registry record has an invalid status; refusing to migrate it.");
  }
  return {
    PK: `WORKSPACE#${record.workspaceId}#WHATSAPP_NUMBERS`,
    SK: `NUMBER#${record.phoneNumberId}`,
    entityType: "WHATSAPP_NUMBER_INDEX",
    phoneNumberId: record.phoneNumberId,
    workspaceId: record.workspaceId,
    status: record.status,
    ...(record.businessAccountId ? { businessAccountId: record.businessAccountId } : {}),
    createdAt: record.createdAt || new Date().toISOString(),
    updatedAt: record.updatedAt || new Date().toISOString()
  };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const tableName = process.env.DYNAMODB_TABLE || "JoyInboxMessages";
  if (!/^[A-Za-z0-9_.-]{3,255}$/.test(tableName)) throw new Error("DYNAMODB_TABLE is invalid.");
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1";
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
    marshallOptions: { removeUndefinedValues: true }
  });

  let lastKey;
  let scanned = 0;
  let candidates = 0;
  let created = 0;
  let alreadyPresent = 0;
  let skipped = 0;

  console.log(`Mode: ${apply ? "APPLY (writes enabled)" : "DRY RUN (no writes)"}`);
  console.log(`Table: ${tableName}; Region: ${region}`);

  do {
    const page = await client.send(new ScanCommand({
      TableName: tableName,
      FilterExpression: "entityType = :type",
      ExpressionAttributeValues: { ":type": "WHATSAPP_NUMBER" },
      ExclusiveStartKey: lastKey
    }));
    lastKey = page.LastEvaluatedKey;
    for (const record of page.Items || []) {
      scanned += 1;
      const index = buildIndexItem(record);
      if (!index) { skipped += 1; continue; }
      candidates += 1;
      if (!apply) continue;

      try {
        await client.send(new PutCommand({
          TableName: tableName,
          Item: index,
          ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)"
        }));
        created += 1;
      } catch (error) {
        if (error.name !== "ConditionalCheckFailedException") throw error;
        const existing = await client.send(new GetCommand({
          TableName: tableName,
          Key: { PK: index.PK, SK: index.SK },
          ConsistentRead: true
        }));
        if (existing.Item?.entityType === "WHATSAPP_NUMBER_INDEX" &&
            existing.Item?.workspaceId === index.workspaceId &&
            existing.Item?.phoneNumberId === index.phoneNumberId) {
          alreadyPresent += 1;
        } else {
          throw new Error(`Index key collision for phone number ${index.phoneNumberId}; no overwrite was performed.`);
        }
      }
    }
  } while (lastKey);

  console.log(JSON.stringify({
    mode: apply ? "apply" : "dry-run",
    scannedRegistryRecords: scanned,
    eligibleRecords: candidates,
    created,
    alreadyPresent,
    skipped
  }, null, 2));
  if (!apply) console.log("Review the counts, then rerun with --apply to create missing index items.");
}

if (require.main === module) {
  main().catch(error => {
    console.error("WhatsApp number index migration failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { buildIndexItem };
