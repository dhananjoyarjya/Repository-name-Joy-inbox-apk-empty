import { auth } from "../firebase/config";
import type { Chat, ChatMessage } from "../types";

const API_URL = import.meta.env.VITE_API_BASE_URL;
const MESSAGE_PAGE_SIZE = 50;
const CHAT_PAGE_SIZE = 50;

function timestampValue(value: unknown): number {
  if (value && typeof value === "object" && "toDate" in value && typeof (value as { toDate?: unknown }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate().getTime();
  }
  const time = new Date((value || 0) as string | number | Date).getTime();
  return Number.isFinite(time) ? time : 0;
}

async function requestAws<T>(path: string): Promise<T> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again.");
  const token = await user.getIdToken();
  const response = await fetch(API_URL.replace(/\\/$/, "") + path, { headers: { Authorization: "Bearer " + token } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "AWS data could not be loaded.");
  return result as T;
}

function listen<T>(load: () => Promise<T>, onValue: (value: T) => void, onError?: (error: Error) => void): () => void {
  let active = true;
  let loading = false;
  const refresh = async () => {
    if (!active || loading) return;
    loading = true;
    try { const value = await load(); if (active) onValue(value); }
    catch (error) { if (active) onError?.(error instanceof Error ? error : new Error("AWS data could not be loaded.")); }
    finally { loading = false; }
  };
  void refresh();
  const timer = window.setInterval(() => { void refresh(); }, 5000);
  return () => { active = false; window.clearInterval(timer); };
}

export async function getChatById(chatId: string): Promise<Chat | null> {
  if (!/^\\d{6,20}$/.test(chatId)) return null;
  try { const result = await requestAws<{ chat: Chat }>("/chat?chatId=" + encodeURIComponent(chatId)); return result.chat || null; }
  catch (error) { if (error instanceof Error && error.message.includes("not found")) return null; throw error; }
}

export async function getWhatsAppMessage(chatId: string, messageId: string): Promise<ChatMessage | null> {
  if (!/^\\d{6,20}$/.test(chatId) || !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) return null;
  try { const query = new URLSearchParams({ chatId, messageId }); const result = await requestAws<{ message: ChatMessage }>("/message?" + query.toString()); return result.message || null; }
  catch (error) { if (error instanceof Error && error.message.includes("not found")) return null; throw error; }
}

export function listenToChats(callback: (chats: Chat[], cursor: string | null, hasOlder: boolean) => void, onError?: (error: Error) => void): () => void {
  return listen(async () => {
    const result = await requestAws<{ chats: Chat[]; nextCursor: string | null }>("/chats?limit=" + CHAT_PAGE_SIZE);
    return { ...result, chats: [...result.chats].sort((a, b) => timestampValue(b.lastMessageAt) - timestampValue(a.lastMessageAt)) };
  }, (page) => callback(page.chats, page.nextCursor, Boolean(page.nextCursor)), onError);
}

export async function loadOlderChats(cursor: string) {
  const query = new URLSearchParams({ limit: String(CHAT_PAGE_SIZE), cursor });
  const page = await requestAws<{ chats: Chat[]; nextCursor: string | null }>("/chats?" + query.toString());
  const chats = [...page.chats].sort((a, b) => new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime());
  return { chats, cursor: page.nextCursor || cursor, hasOlder: Boolean(page.nextCursor) };
}

export function listenToMessages(chatId: string, callback: (messages: ChatMessage[], cursor: string | null, hasOlder: boolean) => void, onError?: (error: Error) => void): () => void {
  return listen(async () => {
    const query = new URLSearchParams({ chatId, limit: String(MESSAGE_PAGE_SIZE), order: "desc" });
    return requestAws<{ messages: ChatMessage[]; nextCursor: string | null }>("/messages?" + query.toString());
  }, (page) => callback([...page.messages].reverse(), page.nextCursor, Boolean(page.nextCursor)), onError);
}

export function listenToPinnedMessages(chatId: string, callback: (messages: ChatMessage[]) => void, onError?: (error: Error) => void): () => void {
  return listen(async () => {
    const query = new URLSearchParams({ chatId, limit: "100", order: "desc" });
    const page = await requestAws<{ messages: ChatMessage[] }>("/messages?" + query.toString());
    return page.messages.filter((message) => message.pinned).sort((a, b) => timestampValue(a.timestamp) - timestampValue(b.timestamp));
  }, callback, onError);
}

export async function loadOlderMessages(chatId: string, cursor: string) {
  const query = new URLSearchParams({ chatId, limit: String(MESSAGE_PAGE_SIZE), order: "desc", cursor });
  const page = await requestAws<{ messages: ChatMessage[]; nextCursor: string | null }>("/messages?" + query.toString());
  return { messages: [...page.messages].reverse(), cursor: page.nextCursor || cursor, hasOlder: Boolean(page.nextCursor) };
}
