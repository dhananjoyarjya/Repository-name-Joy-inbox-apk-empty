import { auth } from "../firebase/config";

const API_URL = import.meta.env.VITE_API_BASE_URL;

export interface ConversationNote {
  id: string;
  chatId: string;
  text: string;
  authorEmail?: string;
  createdAt: string;
}

export interface ConversationWorkspace {
  chatId: string;
  status: "open" | "pending" | "resolved";
  tags: string[];
  notes: ConversationNote[];
}

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again.");
  const token = await user.getIdToken();
  const response = await fetch(API_URL.replace(/\/$/, "") + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Conversation workspace request failed.");
  return result as T;
}

export function getConversationWorkspace(chatId: string) {
  return request<ConversationWorkspace>("/chat-workspace?chatId=" + encodeURIComponent(chatId));
}

export function updateConversationWorkspace(chatId: string, update: { status?: ConversationWorkspace["status"]; tags?: string[] }) {
  return request<{ success: boolean }>("/chat-workspace", "POST", { chatId, ...update });
}

export function addConversationNote(chatId: string, text: string) {
  return request<{ success: boolean; note: ConversationNote }>("/notes", "POST", { chatId, text });
}

export function deleteConversationNote(chatId: string, noteId: string) {
  return request<{ success: boolean }>("/notes", "DELETE", { chatId, noteId });
}
