import { getAccessToken } from "./auth";
import type { Chat, ChatMessage } from "../types";

const API_URL = import.meta.env.VITE_API_BASE_URL;
const MESSAGE_PAGE_SIZE = 50;
const CHAT_PAGE_SIZE = 50;
type Page<T> = { items: T[]; nextCursor: string | null };
type ChatRecord = Chat & { chatId?: string; lastMessageAt?: string | number | Date | null };
type ChatPage = { chats?: ChatRecord[]; nextCursor?: string | null };
type MessagePage = { messages?: ChatMessage[]; nextCursor?: string | null };

function endpoint(path: string) {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  return `${API_URL.replace(/\/$/, "")}/${path}`;
}
async function request<T>(path: string): Promise<T> {
  const token = getAccessToken();
  if (!token) throw new Error("Please sign in again to load your inbox.");
  const response = await fetch(endpoint(path), {
    headers: { Authorization: `Bearer ${token}` }
  });
  const result = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(result.error || "Inbox data could not be loaded.");
  return result;
}
function normalizeChat(chat: Chat): Chat {
  return { ...chat, id: chat.id || chat.chatId || String(chat.customerPhone || "").replace(/\D/g, ""),
    lastMessageAt: chat.lastMessageAt ? new Date(chat.lastMessageAt as unknown as string) : null };
}
function normalizeMessage(message: ChatMessage): ChatMessage {
  return { ...message, id: message.id || message.messageId,
    timestamp: message.timestamp ? new Date(message.timestamp as unknown as string) : null };
}
export async function getChatById(chatId: string): Promise<Chat | null> {
  if (!/^\d{6,20}$/.test(chatId)) return null;
  const result = await request<ChatPage>(`customer/chats?limit=100`);
  const chat = (result.chats || []).find((item) => item.id === chatId || item.customerPhone?.replace(/\D/g, "") === chatId);
  return chat ? normalizeChat(chat) : null;
}
export async function getWhatsAppMessage(chatId: string, messageId: string): Promise<ChatMessage | null> {
  if (!/^\d{6,20}$/.test(chatId) || !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) return null;
  const result = await request<MessagePage>(`customer/messages?chatId=${encodeURIComponent(chatId)}&limit=100`);
  const message = (result.messages || []).find((item) => item.messageId === messageId || item.id === messageId);
  return message ? normalizeMessage(message) : null;
}
export function listenToChats(
  callback: (chats: Chat[], cursor: string | null, hasOlder: boolean) => void,
  onError?: (error: Error) => void
) {
  let active = true;
  let timer: ReturnType<typeof setInterval> | undefined;
  let cursor: string | null = null;
  const refresh = async () => {
    try {
      const result = await request<ChatPage>(`customer/chats?limit=${CHAT_PAGE_SIZE}`);
      if (!active) return;
      cursor = result.nextCursor || null;
      const chats = (result.chats || []).map(normalizeChat);
      callback(chats, cursor, Boolean(cursor));
    } catch (error) {
      if (active) onError?.(error instanceof Error ? error : new Error("Chats could not load."));
    }
  };
  void refresh();
  timer = setInterval(() => { void refresh(); }, 10000);
  return () => { active = false; if (timer) clearInterval(timer); };
}
export async function loadOlderChats(cursor: string): Promise<{ chats: Chat[]; cursor: string | null; hasOlder: boolean }> {
  const result = await request<ChatPage>(`customer/chats?limit=${CHAT_PAGE_SIZE}&cursor=${encodeURIComponent(cursor)}`);
  return { chats: (result.chats || []).map(normalizeChat), cursor: result.nextCursor || null, hasOlder: Boolean(result.nextCursor) };
}
export function listenToMessages(
  chatId: string,
  callback: (messages: ChatMessage[], cursor: string | null, hasOlder: boolean) => void,
  onError?: (error: Error) => void
) {
  let active = true;
  let timer: ReturnType<typeof setInterval> | undefined;
  let cursor: string | null = null;
  const refresh = async () => {
    try {
      const result = await request<MessagePage>(`customer/messages?chatId=${encodeURIComponent(chatId)}&limit=${MESSAGE_PAGE_SIZE}`);
      if (!active) return;
      cursor = result.nextCursor || null;
      callback((result.messages || []).map(normalizeMessage).reverse(), cursor, Boolean(cursor));
    } catch (error) {
      if (active) onError?.(error instanceof Error ? error : new Error("Messages could not load."));
    }
  };
  void refresh();
  timer = setInterval(() => { void refresh(); }, 5000);
  return () => { active = false; if (timer) clearInterval(timer); };
}
export function listenToPinnedMessages(
  chatId: string,
  callback: (messages: ChatMessage[]) => void,
  onError?: (error: Error) => void
) {
  let active = true;
  let timer: ReturnType<typeof setInterval> | undefined;
  const refresh = async () => {
    try {
      const result = await request<MessagePage>(`customer/messages?chatId=${encodeURIComponent(chatId)}&limit=100`);
      if (active) callback((result.messages || []).filter((item) => item.pinned).map(normalizeMessage));
    } catch (error) {
      if (active) onError?.(error instanceof Error ? error : new Error("Pinned messages could not load."));
    }
  };
  void refresh();
  timer = setInterval(() => { void refresh(); }, 10000);
  return () => { active = false; if (timer) clearInterval(timer); };
}
export async function loadOlderMessages(chatId: string, cursor: string): Promise<{ messages: ChatMessage[]; cursor: string | null; hasOlder: boolean }> {
  const result = await request<MessagePage>(`customer/messages?chatId=${encodeURIComponent(chatId)}&limit=${MESSAGE_PAGE_SIZE}&cursor=${encodeURIComponent(cursor)}`);
  return {
    messages: (result.messages || []).map(normalizeMessage).reverse(),
    cursor: result.nextCursor || null,
    hasOlder: Boolean(result.nextCursor)
  };
}
