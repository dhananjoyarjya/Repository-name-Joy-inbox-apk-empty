"use strict";

const crypto = require("crypto");
const { getNamedRecord, saveNamedRecord } = require("./awsRepository");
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

function validateTenantId(tenantId) {
  if (typeof tenantId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) {
    const error = new Error("A valid customer workspace ID is required.");
    error.statusCode = 400;
    throw error;
  }
  return tenantId;
}

async function grantFreeAccess(admin, tenantId, { planId = "pro", expiresAt = null, reason = "" }) {
  if (!admin?.isPlatformOwner) {
    const error = new Error("Only the verified platform owner can grant free access.");
    error.statusCode = 403;
    throw error;
  }
  tenantId = validateTenantId(tenantId);
  if (String(planId).toLowerCase() !== "pro") {
    const error = new Error("Admin Free access grants are limited to the Pro plan.");
    error.statusCode = 400;
    throw error;
  }
  const plan = getPlan("pro");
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
  tenantId = validateTenantId(tenantId);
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

async function listCustomers(owner, { query = "", cursor, limit = 20 } = {}) {
  if (!owner?.isPlatformOwner) {
    const error = new Error("Only the platform owner can list customers.");
    error.statusCode = 403;
    throw error;
  }
  const normalizedQuery = String(query).trim().toLowerCase();
  if (normalizedQuery.length > 200) {
    const error = new Error("Customer search must be 200 characters or fewer.");
    error.statusCode = 400;
    throw error;
  }
  const pageSize = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const customers = [];
  let nextCursor = cursor;

  do {
    const page = await scanRecords(
      "#entityType = :workspace",
      { "#entityType": "entityType" },
      { ":workspace": "WORKSPACE" },
      100,
      nextCursor
    );
    for (const item of page.items) {
      const customer = {
        tenantId: item.tenantId,
        ownerEmail: item.ownerEmail || "",
        name: item.name || "",
        status: item.status || "",
        createdAt: item.createdAt || null,
        onboardingStatus: item.onboardingStatus || ""
      };
      const searchable = [customer.tenantId, customer.ownerEmail, customer.name]
        .join(" ")
        .toLowerCase();
      if (!normalizedQuery || searchable.includes(normalizedQuery)) customers.push(customer);
    }
    nextCursor = page.lastEvaluatedKey;
  } while (customers.length < pageSize && nextCursor);

  return { items: customers, lastEvaluatedKey: nextCursor };
}

module.exports = {
  verifyRazorpaySignature,
  getEntitlement,
  grantFreeAccess,
  revokeFreeAccess,
  listCustomers
};
