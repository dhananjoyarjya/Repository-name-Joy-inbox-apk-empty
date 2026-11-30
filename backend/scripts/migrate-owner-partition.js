const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, QueryCommand, PutCommand } = require("@aws-sdk/lib-dynamodb");

const REGION = process.env.AWS_REGION || "ap-south-1";
const TABLE_NAME = process.env.JOY_INBOX_TABLE || "JoyInboxMessages";
const SOURCE_OWNER_UID = process.env.SOURCE_OWNER_UID || "Vy49nGnw74gR5SFHmjN0DOQ2QFE3";
const TARGET_OWNER_SUB = process.env.COGNITO_OWNER_SUB || "9113ad9a-50b1-703d-cbda-b97bfafa3eaf";
const SOURCE_PK = "OWNER#" + SOURCE_OWNER_UID;
const TARGET_PK = "OWNER#" + TARGET_OWNER_SUB;
const APPLY = process.argv.includes("--apply");

if (SOURCE_PK === TARGET_PK) throw new Error("Source and target owner partitions must be different.");

const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }), {
  marshallOptions: { removeUndefinedValues: true },
});

async function main() {
  let cursor;
  let scanned = 0;
  let copied = 0;
  let alreadyPresent = 0;

  do {
    const page = await client.send(new QueryCommand({
      TableName: TABLE_NAME,
      KeyConditionExpression: "PK = :pk",
      ExpressionAttributeValues: { ":pk": SOURCE_PK },
      ExclusiveStartKey: cursor,
    }));

    for (const item of page.Items || []) {
      scanned += 1;
      if (!APPLY) continue;
      const copy = { ...item, PK: TARGET_PK, migratedFrom: SOURCE_PK, migratedAt: new Date().toISOString() };
      try {
        await client.send(new PutCommand({
          TableName: TABLE_NAME,
          Item: copy,
          ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
        }));
        copied += 1;
      } catch (error) {
        if (error.name === "ConditionalCheckFailedException") alreadyPresent += 1;
        else throw error;
      }
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor);

  console.log(JSON.stringify({
    mode: APPLY ? "APPLY" : "DRY_RUN",
    sourcePartition: SOURCE_PK,
    targetPartition: TARGET_PK,
    scanned,
    copied,
    alreadyPresent,
    sourceRetained: true,
  }, null, 2));
}

main().catch((error) => {
  console.error("Owner partition migration failed:", error);
  process.exitCode = 1;
});
