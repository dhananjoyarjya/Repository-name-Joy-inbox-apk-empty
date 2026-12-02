"use strict";

const { scanRecords, updateRecord, setMediaRetentionTag } = require("../src/awsStorage");
const { getExpiryEpoch, getTenantRetentionDays } = require("../src/retentionPolicy");

const EXPIRABLE_TYPES = ["MESSAGE", "CHAT", "NOTE", "DELETED_CHAT"];

function getRecordTimestamp(item) {
  if (item.entityType === "MESSAGE") return item.timestamp || item.createdAt;
  if (item.entityType === "CHAT") return item.lastMessageAt || item.updatedAt;
  if (item.entityType === "DELETED_CHAT") return item.deletedAt || item.createdAt;
  return item.createdAt || item.updatedAt;
}

async function backfillRetention({
  apply = false,
  scan = scanRecords,
  update = updateRecord,
  tagMedia = setMediaRetentionTag,
  getRetentionDays = getTenantRetentionDays
} = {}) {
  const counts = { scanned: 0, ttlPlanned: 0, ttlUpdated: 0, mediaPlanned: 0, mediaTagged: 0, skipped: 0 };
  let cursor;

  do {
    const page = await scan(
      "#entityType IN (:message, :chat, :note, :deletedChat)",
      { "#entityType": "entityType" },
      {
        ":message": "MESSAGE",
        ":chat": "CHAT",
        ":note": "NOTE",
        ":deletedChat": "DELETED_CHAT"
      },
      100,
      cursor
    );

    for (const item of page.items) {
      counts.scanned += 1;
      const tenantId = String(item.PK || "").startsWith("OWNER#") ? item.PK.slice(6) : "";
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) {
        counts.skipped += 1;
        continue;
      }

      const retentionDays = await getRetentionDays(tenantId);
      let expiresAtEpoch;
      try {
        expiresAtEpoch = getExpiryEpoch(getRecordTimestamp(item), retentionDays);
      } catch {
        counts.skipped += 1;
        continue;
      }

      if (!Number.isSafeInteger(item.expiresAtEpoch)) {
        counts.ttlPlanned += 1;
        if (apply) {
          await update(item.PK, item.SK, { expiresAtEpoch });
          counts.ttlUpdated += 1;
        }
      }

      if (typeof item.mediaStoragePath === "string" && item.mediaStoragePath) {
        counts.mediaPlanned += 1;
        if (apply) {
          await tagMedia(item.mediaStoragePath, retentionDays);
          counts.mediaTagged += 1;
        }
      }
    }

    cursor = page.lastEvaluatedKey;
  } while (cursor);

  return { mode: apply ? "apply" : "dry-run", ...counts };
}

if (require.main === module) {
  const apply = process.argv.includes("--apply");
  backfillRetention({ apply })
    .then((result) => console.info(JSON.stringify(result)))
    .catch((error) => {
      console.error("Retention backfill failed:", error);
      process.exitCode = 1;
    });
}

module.exports = { backfillRetention, getRecordTimestamp };
