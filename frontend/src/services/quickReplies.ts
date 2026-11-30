import { auth } from "../firebase/config";
import type { QuickReply } from "../types";

const API_URL = import.meta.env.VITE_API_BASE_URL;

function assertUser(userId: string) {
  if (!auth.currentUser) throw new Error("Please sign in first.");
  if (auth.currentUser.uid !== userId) throw new Error("You are not authorized to access these replies.");
}

async function request<T>(method: "GET" | "POST" | "DELETE", body?: unknown): Promise<T> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again.");
  const token = await user.getIdToken();
  const response = await fetch(API_URL.replace(/\/$/, "") + "/quick-replies", { method, headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Quick reply request failed.");
  return result as T;
}

function validateQuickReply(data: { title: string; shortcut: string; message: string }) {
  const title = data.title.trim();
  const shortcut = data.shortcut.trim().replace(/^\/+/, "").toLowerCase();
  const message = data.message.trim();
  if (!title || !message) throw new Error("Title and message are required.");
  if (title.length > 60 || shortcut.length > 30 || message.length > 4096 || (shortcut && !/^[a-z0-9_-]+$/.test(shortcut))) throw new Error("Quick Reply is longer than the allowed limit or has an invalid shortcut.");
  return { title, shortcut, message };
}

export function listenToQuickReplies(userId: string, callback: (replies: QuickReply[]) => void, onError?: (error: Error) => void): () => void {
  assertUser(userId);
  let active = true;
  let loading = false;
  const refresh = async () => {
    if (!active || loading) return;
    loading = true;
    try { const result = await request<{ replies: QuickReply[] }>("GET"); if (active) callback(result.replies || []); }
    catch (error) { if (active) onError?.(error instanceof Error ? error : new Error("Quick replies could not be loaded.")); }
    finally { loading = false; }
  };
  void refresh();
  const timer = window.setInterval(() => void refresh(), 10000);
  return () => { active = false; window.clearInterval(timer); };
}

export async function addQuickReply(userId: string, data: { title: string; shortcut: string; message: string }) {
  assertUser(userId);
  return request<{ success: boolean; id: string }>("POST", validateQuickReply(data));
}

export async function updateQuickReply(userId: string, replyId: string, data: { title: string; shortcut: string; message: string }) {
  assertUser(userId);
  if (!replyId.trim()) throw new Error("Quick Reply ID is required.");
  return request<{ success: boolean; id: string }>("POST", { ...validateQuickReply(data), replyId });
}

export async function deleteQuickReply(userId: string, replyId: string) {
  assertUser(userId);
  if (!replyId.trim()) throw new Error("Quick Reply ID is required.");
  return request<{ success: boolean }>("DELETE", { replyId });
}
