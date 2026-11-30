import { getCognitoIdToken } from "./cognitoSession";

const API_URL = import.meta.env.VITE_API_BASE_URL;

export type AdminCustomer = {
  customer: {
    tenantId: string;
    name?: string;
    ownerEmail?: string;
    createdAt?: string;
    status?: string;
  };
  subscription: null | {
    planId?: string;
    status?: string;
  };
  entitlement: null | {
    type?: string;
    planId?: string;
    status?: string;
    expiresAt?: string | null;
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
  if (!response.ok) throw new Error(result.error || "Admin customer request failed.");
  return result as T;
}

export function searchAdminCustomers(search: string, cursor?: string) {
  const params = new URLSearchParams();
  if (search.trim()) params.set("search", search.trim());
  if (cursor) params.set("cursor", cursor);
  return request<AdminCustomerPage>(`/admin/customers?${params.toString()}`);
}

export function grantCustomerFreeProAccess(input: {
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

export function revokeCustomerFreeProAccess(tenantId: string, reason: string) {
  return request<{ success: boolean }>("/admin/free-access/revoke", "POST", { tenantId, reason });
}
