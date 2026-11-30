"use strict";

const crypto = require("crypto");
const { getNamedRecord, saveNamedRecord } = require("./awsRepository");
const { scanRecords } = require("./awsStorage");
const { getPlan, resolveSubscriptionStatus, getMonthlyUsagePeriod } = require("./subscriptionPolicy");

function verifyRazorpaySignature(body, signature, secret) {
  if (!secret || typeof body !== "string" || typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = crypto.createHmac("sha256", secret).update(body).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signature, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function getEntitlement(tenantId) {
  return getNamedRecord(tenantId, "ENTITLEMENT", "current");
}

function validateCustomerTenantId(tenantId, owner) {
  if (typeof tenantId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(tenantId) ||
      tenantId === String(owner.sub || owner.uid || "")) {
    throw Object.assign(new Error("A valid customer workspace is required."), { statusCode: 400 });
  }
}

async function assertCustomerWorkspace(tenantId) {
  const workspace = await getNamedRecord(tenantId, "WORKSPACE", "profile");
  if (!workspace || workspace.tenantId !== tenantId) {
    throw Object.assign(new Error("Customer workspace was not found."), { statusCode: 404 });
  }
}

async function grantFreeAccess(admin, tenantId, { planId = "pro", expiresAt = null, reason = "" }) {
  if (!admin?.isPlatformOwner) {
    const error = new Error("Only the verified platform owner can grant free access.");
    error.statusCode = 403;
    throw error;
  }
  validateCustomerTenantId(tenantId, admin);
  if (planId !== "pro") {
    throw Object.assign(new Error("Admin free access is limited to the Pro plan."), { statusCode: 400 });
  }
  const plan = getPlan(planId);
  if (expiresAt !== null) {
    const end = new Date(expiresAt);
    if (Number.isNaN(end.getTime()) || end.getTime() <= Date.now()) throw Object.assign(new Error("A valid future expiry date is required."), { statusCode: 400 });
  }
  await assertCustomerWorkspace(tenantId);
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
  validateCustomerTenantId(tenantId, admin);
  await assertCustomerWorkspace(tenantId);
  const existing = await getEntitlement(tenantId);
  if (!existing || existing.type !== "admin_free" || existing.status !== "active") {
    throw Object.assign(new Error("This customer does not have active admin-granted access."), { statusCode: 409 });
  }
  const now = new Date().toISOString();
  await saveNamedRecord(tenantId, "ENTITLEMENT", "current", {
    tenantId, type: "admin_free", status: "revoked",
    revokedBy: String(admin.sub || admin.uid || ""), revokedReason: String(reason || "").slice(0, 1000),
    revokedAt: now
  });
  await saveNamedRecord(tenantId, "AUDIT", now + ":" + crypto.randomUUID(), {
    action: "revoke_free_access", tenantId, adminSub: String(admin.sub || admin.uid || ""),
    reason: String(reason || "").slice(0, 1000), createdAt: now
  });
}

async function listCustomers(owner, { search, query, cursor, limit = 100 } = {}) {
  if (!owner?.isPlatformOwner) {
    const error = new Error("Only the platform owner can list customers.");
    error.statusCode = 403;
    throw error;
  }
  const searchTerm = search === undefined ? query ?? "" : search;
  if (typeof searchTerm !== "string" || searchTerm.length > 128) {
    throw Object.assign(new Error("Customer search must be 128 characters or fewer."), { statusCode: 400 });
  }
  const pageSize = Math.min(Math.max(Number(limit) || 100, 1), 100);
  const normalizedSearch = searchTerm.trim().toLocaleLowerCase();
  const customers = [];
  let nextCursor = cursor;
  do {
    const page = await scanRecords(
      "entityType = :workspace",
      { "#entityType": "entityType" },
      { ":workspace": "WORKSPACE" },
      pageSize,
      nextCursor
    );
    const matches = page.items.map((item) => ({
      tenantId: item.tenantId,
      name: item.name,
      ownerEmail: item.ownerEmail,
      status: item.status,
      createdAt: item.createdAt,
      onboardingStatus: item.onboardingStatus
    })).filter((customer) => !normalizedSearch || [customer.tenantId, customer.name, customer.ownerEmail]
      .some((value) => String(value || "").toLocaleLowerCase().includes(normalizedSearch)));
    customers.push(...matches.slice(0, pageSize - customers.length));
    nextCursor = page.lastEvaluatedKey;
  } while (normalizedSearch && customers.length < pageSize && nextCursor);
  return { items: customers, lastEvaluatedKey: nextCursor };
}

module.exports = {
  verifyRazorpaySignature,
  getEntitlement,
  grantFreeAccess,
  revokeFreeAccess,
  listCustomers
};
