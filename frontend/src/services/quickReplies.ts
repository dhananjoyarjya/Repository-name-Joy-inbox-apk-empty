import { getAccessToken } from "./auth";
import type { QuickReply } from "../types";

const API_URL = import.meta.env.VITE_API_BASE_URL;
const listeners = new Map<string, Set<(items: QuickReply[]) => void>>();
function endpoint() {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  return `${API_URL.replace(/\/$/, "")}/customer/quick-replies`;
}
async function request(path: string, init: RequestInit = {}) {
  const response = await fetch(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${getAccessToken()}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Quick Replies request failed.");
  return result as { quickReplies?: QuickReply[]; quickReply?: QuickReply };
}
async function load(userId: string) {
  const result = await request(endpoint());
  const items = (result.quickReplies || []) as QuickReply[];
  listeners.get(userId)?.forEach((callback) => callback(items));
  return items;
}
function validate(data: { title: string; shortcut: string; message: string }) {
  const title = data.title.trim();
  const shortcut = data.shortcut.trim().replace(/^\/+/, "").toLowerCase();
  const message = data.message.trim();
  if (!title || !message) throw new Error("Title and message are required.");
  if (title.length > 60 || shortcut.length > 30 || message.length > 4096) {
    throw new Error("Quick Reply is longer than the allowed limit.");
  }
  return { title, shortcut, message };
}
export function listenToQuickReplies(
  userId: string,
  callback: (replies: QuickReply[]) => void,
  onError?: (error: Error) => void
) {
  const group = listeners.get(userId) || new Set<(items: QuickReply[]) => void>();
  group.add(callback);
  listeners.set(userId, group);
  void load(userId).catch((error: unknown) => onError?.(error instanceof Error ? error : new Error("Quick Replies could not load.")));
  return () => {
    group.delete(callback);
    if (!group.size) listeners.delete(userId);
  };
}
export async function addQuickReply(userId: string, data: { title: string; shortcut: string; message: string }) {
  const result = await request(endpoint(), { method: "POST", body: JSON.stringify(validate(data)) });
  await load(userId);
  return { id: result.quickReply?.id };
}
export async function updateQuickReply(userId: string, replyId: string, data: { title: string; shortcut: string; message: string }) {
  if (!replyId.trim()) throw new Error("Quick Reply ID is required.");
  await request(endpoint(), { method: "POST", body: JSON.stringify({ ...validate(data), id: replyId }) });
  await load(userId);
}
export async function deleteQuickReply(userId: string, replyId: string) {
  if (!replyId.trim()) throw new Error("Quick Reply ID is required.");
  await request(endpoint(), { method: "DELETE", body: JSON.stringify({ id: replyId }) });
  await load(userId);
}
