"use strict";

const { getRecord } = require("./awsStorage");
const { getPlan } = require("./subscriptionPolicy");

const retentionCache = new Map();
const CACHE_DURATION_MS = 60_000;

function validateTenantId(tenantId) {
  if (typeof tenantId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) {
    throw new TypeError("A valid tenant ID is required for retention policy.");
  }
  return tenantId;
}

async function getTenantRetentionDays(tenantId) {
  const id = validateTenantId(tenantId);
  const cached = retentionCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.days;

  const partition = "OWNER#" + id;
  const [subscription, entitlement] = await Promise.all([
    getRecord(partition, "SUBSCRIPTION#current"),
    getRecord(partition, "ENTITLEMENT#current")
  ]);
  const entitlementIsActive = entitlement?.status === "active" &&
    (!entitlement.expiresAt || new Date(entitlement.expiresAt).getTime() > Date.now());
  const planId = entitlementIsActive ? entitlement.planId : subscription?.planId || "lite";
  const days = getPlan(String(planId || "lite")).retentionDays;
  retentionCache.set(id, { days, expiresAt: Date.now() + CACHE_DURATION_MS });
  return days;
}

function getExpiryEpoch(timestamp, retentionDays) {
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp || Date.now());
  if (Number.isNaN(date.getTime())) throw new TypeError("A valid retention timestamp is required.");
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1) {
    throw new TypeError("A positive retention duration is required.");
  }
  return Math.floor(date.getTime() / 1000) + retentionDays * 24 * 60 * 60;
}

module.exports = { getTenantRetentionDays, getExpiryEpoch };
