import { auth } from "../firebase/config";

const API_URL = import.meta.env.VITE_API_BASE_URL;

export interface JoyInboxAnalytics {
  counts: {
    conversations: number;
    unreadConversations: number;
    unreadMessages: number;
    pinned: number;
    archived: number;
    open: number;
    pending: number;
    resolved: number;
    activeLast7Days: number;
  };
  partial: boolean;
  generatedAt: string;
}

export async function loadJoyInboxAnalytics(): Promise<JoyInboxAnalytics> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again.");
  const token = await user.getIdToken();
  const response = await fetch(API_URL.replace(/\/$/, "") + "/analytics", {
    headers: { Authorization: "Bearer " + token },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Analytics could not be loaded.");
  return result as JoyInboxAnalytics;
}
