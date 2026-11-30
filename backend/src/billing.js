"use strict";

const crypto = require("crypto");
const { getNamedRecord, saveNamedRecord, listNamedRecords } = require("./awsRepository");
const { scanRecords } = require("./awsStorage");
const { getPlan, resolveSubscriptionStatus, getMonthlyUsagePeriod } = require("./subscriptionPolicy");

function verifyRazorpaySignature(body, signature, secret) {
  if (!secret || typeof body !== "string" || typeof signature !== "string") return false;
  const expected = crypto.createHmac("sha256", secret).update(body).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signature, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function getEntitlement(tenantId) {
  return getNamedRecord(tenantId, "ENTITLEMENT", "current");
}

async function grantFreeAccess(admin, tenantId, { planId = "pro", expiresAt = null, reason = "" }) {
  if (!admin?.isPlatformOwner) {
    const error = new Error("Only the verified platform owner can grant free access.");
    error.statusCode = 403;
    throw error;
  }
  const plan = getPlan(planId);
  if (expiresAt !== null) {
    const end = new Date(expiresAt);
    if (Number.isNaN(end.getTime()) || end.getTime() <= Date.now()) throw Object.assign(new Error("A valid future expiry date is required."), { statusCode: 400 });
  }
  const now = new Date();
  const entitlement = {
    tenantId,
    type: "admin_free",
    planId: plan.id,
    status: "active",
    expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
    reason: String(reason || "").trim().slice(0, 1000),
    grantedBy: String(admin.sub || admin.uid || ""),
    startAt: now.toISOString(),
    createdAt: now.toISOString()
  };
  await saveNamedRecord(tenantId, "ENTITLEMENT", "current", entitlement);
  await saveNamedRecord(tenantId, "AUDIT", now.toISOString() + ":" + crypto.randomUUID(), {
    action: "grant_free_access",
    tenantId,
    adminSub: entitlement.grantedBy,
    planId: plan.id,
    expiresAt: entitlement.expiresAt,
    reason: entitlement.reason,
    createdAt: now.toISOString()
  });
  return entitlement;
}

async function revokeFreeAccess(admin, tenantId, reason = "") {
  if (!admin?.isPlatformOwner) {
    const error = new Error("Only the verified platform owner can revoke free access.");
    error.statusCode = 403;
    throw error;
  }
  await saveNamedRecord(tenantId, "ENTITLEMENT", "current", {
    tenantId, type: "admin_free", status: "revoked",
    revokedBy: String(admin.sub || admin.uid || ""), revokedReason: String(reason || "").slice(0, 1000),
    revokedAt: new Date().toISOString()
  });
  await saveNamedRecord(tenantId, "AUDIT", new Date().toISOString() + ":" + crypto.randomUUID(), {
    action: "revoke_free_access", tenantId, adminSub: String(admin.sub || admin.uid || ""),
    reason: String(reason || "").slice(0, 1000), createdAt: new Date().toISOString()
  });
}

async function listCustomers(owner) {
  if (!owner?.isPlatformOwner) {
    const error = new Error("Only the platform owner can list customers.");
    error.statusCode = 403;
    throw error;
  }
  const page = await scanRecords(
    "entityType = :workspace",
    { "#entityType": "entityType" },
    { ":workspace": "WORKSPACE" },
    100
  );
  return page.items.map((item) => {
    const { PK, SK, ...customer } = item;
    return customer;
  });
}

module.exports = {
  verifyRazorpaySignature,
  getEntitlement,
  grantFreeAccess,
  revokeFreeAccess,
  listCustomers
};
