import { getCognitoIdToken } from "./cognitoSession";

const API_URL = import.meta.env.VITE_API_BASE_URL;

export type SubscriptionPlan = {
  id: string;
  name: string;
  monthlyPriceInr: number;
  annualPriceInr: number;
  monthlyMessageQuota: number;
  trialMessageQuota: number;
  agentLimit: number;
  storageBytes: number;
  retentionDays: number;
};

export type SubscriptionOverview = {
  plans: SubscriptionPlan[];
  eligibility: { trialAvailable: boolean; trialUsed: boolean };
  subscription: null | {
    planId: string;
    planName: string;
    status: string;
    trialStartedAt?: string;
    trialEndsAt?: string;
    usage: number;
    remainingMessages: number;
    messageQuota: number;
    agentLimit: number;
    storageBytes: number;
    retentionDays: number;
  };
  legacyWorkspace?: boolean;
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
  if (!response.ok) {
    const error = new Error(result.error || "Subscription request failed.");
    Object.assign(error, { statusCode: response.status, code: result.code });
    throw error;
  }
  return result as T;
}

export function getSubscriptionOverview() {
  return request<SubscriptionOverview>("/subscription");
}

export function startFreeTrial(planId: string) {
  return request<{ success: boolean; subscription: SubscriptionOverview["subscription"] }>(
    "/subscription/trial",
    "POST",
    { planId }
  );
}

export function createRazorpaySubscription(planId: string, interval = "monthly") {
  return request<{ keyId: string; subscriptionId: string }>("/subscription/razorpay", "POST", { planId, interval });
}

export function verifyRazorpayCheckout(subscriptionId: string, paymentId: string, signature: string) {
  return request<{ verified: boolean }>("/subscription/razorpay/verify", "POST", { subscriptionId, paymentId, signature });
}

export function cancelRazorpaySubscription(cancelAtCycleEnd = true) {
  return request<{ cancelled: boolean }>("/subscription/razorpay/cancel", "POST", { cancelAtCycleEnd });
}
