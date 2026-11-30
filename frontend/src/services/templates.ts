import { auth } from "../firebase/config";

const API_URL = import.meta.env.VITE_API_BASE_URL;

export interface WhatsAppTemplate {
  name: string;
  status: string;
  language: string;
  category: string;
  components: Array<{ type: string; text?: string; [key: string]: unknown }>;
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
  if (!response.ok) throw new Error(result.error || "WhatsApp template request failed.");
  return result as T;
}

export async function loadApprovedTemplates() {
  const result = await request<{ templates: WhatsAppTemplate[] }>("/templates");
  return result.templates.filter((template) => template.status === "APPROVED");
}

export function sendApprovedTemplate(input: {
  to: string;
  chatId: string;
  name: string;
  language: string;
  components?: unknown[];
  clientMessageId?: string;
}) {
  return request<{ success: boolean; messageId?: string; pending?: boolean }>("/send-template", "POST", {
    ...input,
    clientMessageId: input.clientMessageId || crypto.randomUUID(),
  });
}
