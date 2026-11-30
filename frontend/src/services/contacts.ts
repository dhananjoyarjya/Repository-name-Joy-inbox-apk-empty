import { getAccessToken } from "./auth";
import type { Contact } from "../types";

const API_URL = import.meta.env.VITE_API_BASE_URL;
function endpoint() {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  return `${API_URL.replace(/\/$/, "")}/customer/contacts`;
}
async function request(init: RequestInit = {}) {
  const response = await fetch(endpoint(), {
    ...init,
    headers: {
      Authorization: `Bearer ${getAccessToken()}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const result = await response.json().catch(() => ({})) as { error?: string; contacts?: Contact[]; success?: boolean };
  if (!response.ok) throw new Error(result.error || "Contacts request failed.");
  return result;
}
export function normalizeContactPhone(value: string) {
  const clean = value.trim().replace(/[\s().-]/g, "");
  const international = clean.startsWith("00") ? `+${clean.slice(2)}` : clean;
  const normalized = international.startsWith("+") ? international : `+${international}`;
  if (!/^\+[1-9]\d{6,14}$/.test(normalized)) {
    throw new Error("Enter a valid international phone number including its country code.");
  }
  return normalized;
}
export function listenToContacts(
  _userId: string,
  callback: (contacts: Contact[]) => void,
  onError?: (error: Error) => void
) {
  let active = true;
  void request()
    .then((result) => {
      if (active) callback((result.contacts || []).map((contact) => ({
        ...contact,
        id: contact.id || contact.phone.replace(/\D/g, ""),
      })).sort((a, b) => a.name.localeCompare(b.name)));
    })
    .catch((error: unknown) => {
      if (active) onError?.(error instanceof Error ? error : new Error("Contacts could not load."));
    });
  return () => { active = false; };
}
export async function saveContact(
  userId: string,
  existingId: string | null,
  input: { name: string; phone: string; email: string; notes: string; source?: "local" | "whatsapp" }
) {
  const phone = normalizeContactPhone(input.phone);
  const name = input.name.trim();
  const email = input.email.trim();
  const notes = input.notes.trim();
  if (!name || name.length > 100) throw new Error("Name is required and must be 100 characters or fewer.");
  if (email.length > 254 || notes.length > 1000) throw new Error("Email or notes exceed the allowed length.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  const phoneId = phone.slice(1);
  await request({
    method: "POST",
    body: JSON.stringify({ name, phone, email, notes, source: input.source || "local" }),
  });
  if (existingId && existingId !== phoneId) {
    await request({ method: "DELETE", body: JSON.stringify({ id: existingId }) });
  }
}
export async function deleteContact(_userId: string, contactId: string) {
  if (!/^[1-9]\d{6,14}$/.test(contactId)) throw new Error("A valid contact ID is required.");
  await request({ method: "DELETE", body: JSON.stringify({ id: contactId }) });
}
