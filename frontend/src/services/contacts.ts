import { auth } from "../firebase/config";
import type { Contact } from "../types";

const API_URL = import.meta.env.VITE_API_BASE_URL;

function assertUser(userId: string) {
  if (!auth.currentUser || auth.currentUser.uid !== userId) throw new Error("You are not authorized to manage these contacts.");
}

async function request<T>(method: "GET" | "POST" | "DELETE", body?: unknown): Promise<T> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again.");
  const token = await user.getIdToken();
  const response = await fetch(API_URL.replace(/\/$/, "") + "/contacts", { method, headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Contact request failed.");
  return result as T;
}

export function normalizeContactPhone(value: string) {
  const clean = value.trim().replace(/[\s().-]/g, "");
  const international = clean.startsWith("00") ? `+${clean.slice(2)}` : clean;
  const normalized = international.startsWith("+") ? international : `+${international}`;
  if (!/^\+[1-9]\d{6,14}$/.test(normalized)) throw new Error("Enter a valid international phone number including its country code.");
  return normalized;
}

export function listenToContacts(userId: string, callback: (contacts: Contact[]) => void, onError?: (error: Error) => void): () => void {
  assertUser(userId);
  let active = true;
  let loading = false;
  const refresh = async () => {
    if (!active || loading) return;
    loading = true;
    try { const page = await request<{ contacts: Contact[] }>("GET"); if (active) callback(page.contacts || []); }
    catch (error) { if (active) onError?.(error instanceof Error ? error : new Error("Contacts could not be loaded.")); }
    finally { loading = false; }
  };
  void refresh();
  const timer = window.setInterval(() => void refresh(), 10000);
  return () => { active = false; window.clearInterval(timer); };
}

export async function saveContact(userId: string, existingId: string | null, input: { name: string; phone: string; email: string; notes: string; source?: "local" | "whatsapp" }) {
  assertUser(userId);
  const phone = normalizeContactPhone(input.phone);
  const name = input.name.trim();
  const email = input.email.trim();
  const notes = input.notes.trim();
  if (!name || name.length > 100) throw new Error("Name is required and must be 100 characters or fewer.");
  if (email.length > 254 || notes.length > 1000) throw new Error("Email or notes exceed the allowed length.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  return request<{ success: boolean; id: string }>("POST", { existingId, name, phone, email, notes, source: input.source || "local" });
}

export async function deleteContact(userId: string, contactId: string) {
  assertUser(userId);
  return request<{ success: boolean }>("DELETE", { contactId });
}
