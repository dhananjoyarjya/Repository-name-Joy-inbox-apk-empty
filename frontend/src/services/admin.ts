import { getCognitoIdToken } from "./cognitoSession";

const API_URL = import.meta.env.VITE_API_BASE_URL;

export type AdminCustomer = {
  customer: {
    tenantId: string;
    ownerEmail: string;
    name: string;
    status: string;
    createdAt: string | null;
    onboardingStatus: string;
  };
  subscription: null | {
    planId?: string;
    status?: string;
    billingInterval?: string;
    currentPeriodEnd?: string | null;
  };
  entitlement: null | {
    type?: string;
    planId?: string;
    status?: string;
    expiresAt?: string | null;
    reason?: string;
  };
};

export type AdminCustomerPage = {
  customers: AdminCustomer[];
  nextCursor: string | null;
};

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const token = await getCognitoIdToken();
  const response = await fetch(`${API_URL.replace(/\/$/, "")}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Admin request failed.");
  return result as T;
}

export function searchAdminCustomers(query: string, cursor?: string | null) {
  const params = new URLSearchParams({ q: query, limit: "20" });
  if (cursor) params.set("cursor", cursor);
  return request<AdminCustomerPage>(`/admin/customers?${params.toString()}`);
}

export function grantAdminFreeProAccess(input: {
  tenantId: string;
  lifetime: boolean;
  expiresAt?: string;
  reason: string;
}) {
  return request<{ entitlement: AdminCustomer["entitlement"] }>("/admin/free-access/grant", "POST", {
    ...input,
    planId: "pro"
  });
}

export function revokeAdminFreeProAccess(tenantId: string, reason: string) {
  return request<{ success: boolean }>("/admin/free-access/revoke", "POST", { tenantId, reason });
}
