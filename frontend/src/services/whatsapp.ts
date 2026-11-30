
import { getAccessToken } from "./auth";
import type { ReplyContext } from "../types";

const API_URL = import.meta.env.VITE_API_BASE_URL;
export interface CustomerWhatsAppConnection {
  connected: boolean;
  phoneNumberId: string;
  businessAccountId: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
}

export interface CustomerWhatsAppTemplate {
  id: string;
  name: string;
  status: string;
  category: string | null;
  language: string | null;
  components: Array<Record<string, unknown>>;
}

export async function getCustomerWhatsAppTemplates(phoneNumberId: string): Promise<CustomerWhatsAppTemplate[]> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  if (!/^\d{5,32}$/.test(phoneNumberId)) throw new Error("A valid WhatsApp phone number is required.");
  const response = await fetch(
    `${API_URL.replace(/\/$/, "")}/customer/templates?phoneNumberId=${encodeURIComponent(phoneNumberId)}`,
    { headers: { Authorization: `Bearer ${getAccessToken()}` } }
  );
  const result = await response.json().catch(() => ({})) as { templates?: CustomerWhatsAppTemplate[]; error?: string };
  if (!response.ok) throw new Error(result.error || "WhatsApp templates could not be loaded.");
  if (!Array.isArray(result.templates)) throw new Error("The server returned an invalid templates response.");
  return result.templates;
}

export async function connectCustomerWhatsApp(input: {
  code: string;
  wabaId: string;
  phoneNumberId: string;
}): Promise<CustomerWhatsAppConnection> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const idToken = getAccessToken();
  const response = await fetch(`${API_URL.replace(/\/$/, "")}/customer/whatsapp/connect`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
    body: JSON.stringify(input),
  });
  const result = await response.json().catch(() => ({})) as CustomerWhatsAppConnection & { error?: string };
  if (!response.ok) throw new Error(result.error || "WhatsApp account could not be connected.");
  if (result.connected !== true || !/^\d{5,32}$/.test(result.phoneNumberId) ||
      !/^\d{5,32}$/.test(result.businessAccountId)) {
    throw new Error("The server returned an invalid WhatsApp connection response.");
  }
  return result;
}

const MAX_MEDIA_BYTES = 3 * 1024 * 1024;
const MEDIA_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "video/mp4",
  "video/3gpp",
  "audio/aac",
  "audio/amr",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

class WhatsAppSendError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = "WhatsAppSendError";
  }
}

export async function sendWhatsAppMessage(
  to: string,
  text: string,
  chatId: string,
  source: "manual" | "quick_reply" = "manual",
  replyContext?: ReplyContext,
  clientMessageId: string = crypto.randomUUID()
) {
  if (!API_URL) {
    throw new Error("AWS API URL is not configured.");
  }

  const idToken = getAccessToken();
  if (!idToken) throw new Error("Please sign in again to send messages.");

  const workspaceResponse = await fetch(
    `${API_URL.replace(/\/$/, "")}/me/workspace`,
    { headers: { Authorization: `Bearer ${idToken}` } }
  );
  const workspaceResult = await workspaceResponse.json().catch(() => ({})) as {
    error?: string;
    whatsappNumbers?: Array<{ phoneNumberId: string; status: string }>;
  };
  if (!workspaceResponse.ok) {
    throw new Error(workspaceResult.error || "Your Joy Inbox workspace could not be loaded.");
  }
  const activeNumber = (workspaceResult.whatsappNumbers || []).find(
    (number) => number.status === "active" && /^\d{5,32}$/.test(number.phoneNumberId)
  );
  if (!activeNumber) {
    throw new Error("Connect a WhatsApp Business number to this workspace before sending messages.");
  }

  const response = await fetch(
    `${API_URL.replace(/\/$/, "")}/customer/send`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        phoneNumberId: activeNumber.phoneNumberId,
        to,
        text,
        chatId,
        clientMessageId
      }),
    }
  );

  const result: {
    success?: boolean;
    messageId?: string;
    pending?: boolean;
    error?: string;
    retryable?: boolean;
  } = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new WhatsAppSendError(
      result.error || "Message could not be sent.",
      result.retryable !== false
    );
  }
  if (
    result.success !== true ||
    (typeof result.messageId !== "string" && result.pending !== true)
  ) {
    throw new Error("The server did not confirm the message send.");
  }

  return {
    success: true,
    messageId: result.messageId,
    pending: result.pending,
  };
}

  export async function updateWhatsAppMessageState(
    chatId: string,
    messageId: string,
    pinned: boolean
  ) {
    if (!API_URL) throw new Error("AWS API URL is not configured.");
    if (!/^\d{6,20}$/.test(chatId) || !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) {
      throw new Error("Conversation or message ID is invalid.");
    }
    const idToken = await getIdToken();
    const response = await fetch(`${API_URL.replace(/\/$/, "")}/customer/message-state`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ chatId, messageId, pinned }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(result.error || "Message could not be updated.");
    }
    return result;
  }

  export async function deleteWhatsAppMessages(chatId: string, messageIds: string[]) {
    if (!API_URL) throw new Error("AWS API URL is not configured.");
    if (
      !/^\d{6,20}$/.test(chatId) ||
      messageIds.length < 1 ||
      messageIds.length > 50 ||
      messageIds.some((messageId) => !/^[A-Za-z0-9._:-]{1,256}$/.test(messageId)) ||
      new Set(messageIds).size !== messageIds.length
    ) {
      throw new Error("Select between 1 and 50 valid messages.");
    }
    const idToken = await getIdToken();
    const response = await fetch(`${API_URL.replace(/\/$/, "")}/customer/delete-messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ chatId, messageIds }),
    });
    const result: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = result && typeof result === "object" && "error" in result
        ? String(result.error)
        : "Messages could not be deleted.";
      throw new Error(message);
    }
    if (
      !result ||
      typeof result !== "object" ||
      !("deletedMessageIds" in result) ||
      !Array.isArray(result.deletedMessageIds) ||
      !result.deletedMessageIds.every((messageId: unknown) => typeof messageId === "string")
    ) {
      throw new Error("The server returned an invalid message deletion response.");
    }
    return { deletedMessageIds: result.deletedMessageIds };
  }

export async function updateWhatsAppChatState(
  chatId: string,
  state: {
    pinned?: boolean;
    archived?: boolean;
    markRead?: boolean;
  }
) {
  if (!API_URL) {
    throw new Error("AWS API URL is not configured.");
  }

  if (!/^\+?\d{6,20}$/.test(chatId)) {
    throw new Error("Conversation phone number is invalid.");
  }

  const idToken = getAccessToken();
  const response = await fetch(
    `${API_URL.replace(/\/$/, "")}/customer/chat-state`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ chatId, ...state }),
    }
  );

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(result.error || "Conversation could not be updated.");
  }

  return result;
}

export async function deleteWhatsAppChats(chatIds: string[]) {
  if (!API_URL) {
    throw new Error("AWS API URL is not configured.");
  }
  if (
    chatIds.length < 1 ||
    chatIds.length > 50 ||
    chatIds.some((chatId) => !/^\d{6,20}$/.test(chatId)) ||
    new Set(chatIds).size !== chatIds.length
  ) {
    throw new Error("Select between 1 and 50 valid conversations.");
  }

  const idToken = await getIdToken();
  const response = await fetch(`${API_URL.replace(/\/$/, "")}/customer/delete-chats`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ chatIds }),
  });
  const result: unknown = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message = result && typeof result === "object" && "error" in result
      ? String(result.error)
      : "Selected conversations could not be deleted.";
    throw new Error(message);
  }

  const isFailure = (
    value: unknown
  ): value is { chatId: string; error: string } =>
    Boolean(
      value &&
      typeof value === "object" &&
      "chatId" in value &&
      typeof value.chatId === "string" &&
      "error" in value &&
      typeof value.error === "string"
    );
  if (
    !result ||
    typeof result !== "object" ||
    !("deletedChatIds" in result) ||
    !Array.isArray(result.deletedChatIds) ||
    !result.deletedChatIds.every((chatId: unknown) => typeof chatId === "string") ||
    !("errors" in result) ||
    !Array.isArray(result.errors) ||
    !result.errors.every(isFailure)
  ) {
    throw new Error("The server returned an invalid chat deletion response.");
  }

  return {
    deletedChatIds: result.deletedChatIds,
    errors: result.errors,
  };
}

export function validateWhatsAppAttachment(file: File): "image" | "video" | "audio" | "document" {
  const mimeType = file.type.split(";")[0].trim().toLowerCase();
  if (!MEDIA_TYPES.has(mimeType)) {
    throw new Error("Unsupported file type. Choose JPEG, PNG, MP4, audio, PDF, text, or Office media.");
  }
  if (!file.size || file.size > MAX_MEDIA_BYTES) {
    throw new Error("Attachments must be smaller than 3 MB.");
  }
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return "document";
}

function getIdToken() {
  return getAccessToken();
}

export async function sendWhatsAppAttachment(
  to: string,
  chatId: string,
  file: File,
  caption: string,
  source: "manual" | "quick_reply",
  signal: AbortSignal,
  onProgress: (progress: number) => void,
  replyContext?: ReplyContext,
  clientMessageId: string = crypto.randomUUID()
) {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const type = validateWhatsAppAttachment(file);
  if (type === "audio" && caption.trim()) {
    throw new Error("WhatsApp audio attachments cannot have a caption.");
  }
  if (caption.trim().length > 1024) {
    throw new Error("Caption is too long (maximum 1024 characters).");
  }

  const [idToken, dataUrl] = await Promise.all([
    getIdToken(),
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Attachment could not be read."));
      reader.onabort = () => reject(new DOMException("Attachment read cancelled.", "AbortError"));
      signal.addEventListener("abort", () => reader.abort(), { once: true });
      reader.onload = () => {
        if (typeof reader.result !== "string") {
          reject(new Error("Attachment could not be encoded."));
        } else {
          resolve(reader.result);
        }
      };
      reader.readAsDataURL(file);
    }),
  ]);
  if (signal.aborted) throw new DOMException("Upload cancelled.", "AbortError");
  const workspaceResponse = await fetch(`${API_URL.replace(/\/$/, "")}/me/workspace`, {
    headers: { Authorization: `Bearer ${idToken}` }
  });
  const workspace = await workspaceResponse.json().catch(() => ({})) as { error?: string; whatsappNumbers?: Array<{ phoneNumberId: string; status: string }> };
  if (!workspaceResponse.ok) throw new Error(workspace.error || "Your workspace could not be loaded.");
  const activeNumber = workspace.whatsappNumbers?.find((number) => number.status === "active");
  if (!activeNumber) throw new Error("Connect a WhatsApp Business number before sending attachments.");
  const fileBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const body = JSON.stringify({ phoneNumberId: activeNumber.phoneNumberId, to, chatId, type, mimeType: file.type, filename: file.name, caption: caption.trim(), clientMessageId, fileBase64 });

  return new Promise<{ success: boolean; messageId?: string; pending?: boolean }>((resolve, reject) => {
    const request = new XMLHttpRequest();
    const endpoint = `${API_URL.replace(/\/$/, "")}/customer/send-media`;
    request.open("POST", endpoint);
    request.setRequestHeader("Content-Type", "application/json");
    request.setRequestHeader("Authorization", `Bearer ${idToken}`);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onerror = () => reject(new Error("Network error while uploading attachment."));
    request.onabort = () => reject(new DOMException("Upload cancelled.", "AbortError"));
    request.onload = () => {
      let result: {
        success?: boolean;
        messageId?: string;
        pending?: boolean;
        error?: string;
        retryable?: boolean;
      } = {};
      try {
        result = JSON.parse(request.responseText);
      } catch {
        reject(new Error("The server returned an invalid attachment response."));
        return;
      }
      if (request.status < 200 || request.status >= 300) {
        reject(new WhatsAppSendError(
          result.error || "Attachment could not be sent.",
          result.retryable !== false
        ));
        return;
      }
      if (!result.success || (!result.messageId && !result.pending)) {
        reject(new Error("The server did not confirm the attachment send."));
        return;
      }
      resolve({
        success: true,
        messageId: result.messageId,
        pending: result.pending,
      });
    };
    signal.addEventListener("abort", () => request.abort(), { once: true });
    request.send(body);
  });
}

export async function getWhatsAppMediaUrl(chatId: string, messageId: string) {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const idToken = await getIdToken();
  const query = new URLSearchParams({ chatId, messageId });
  const response = await fetch(
    `${API_URL.replace(/\/$/, "")}/customer/media?${query}`,
    { headers: { Authorization: `Bearer ${idToken}` } }
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.url) {
    throw new Error(result.error || "Media is not currently available.");
  }
  return { url: String(result.url), expiresAt: Number(result.expiresAt) };
}

export async function getWhatsAppConnectionStatus() {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const idToken = await getIdToken();
  const response = await fetch(`${API_URL.replace(/\/$/, "")}/status`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || "Connection diagnostics could not be completed.");
  }
  return result as {
    whatsapp: {
      connected: boolean;
      phoneNumber?: string;
      verifiedName?: string;
      error?: { code: string | number; subcode?: string | number | null; message: string };
    };
    firestore: { connected: boolean; error?: string };
    mediaStorage: { configured: boolean };
    checkedAt: string;
  };
}

export async function getGreetingSettings() {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const idToken = await getIdToken();
  const response = await fetch(`${API_URL.replace(/\/$/, "")}/greeting-settings`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Greeting settings could not be loaded.");
  return {
    enabled: Boolean(result.enabled),
    text: String(result.text || ""),
    trigger: "first_inbound" as const,
  };
}

export async function saveGreetingSettings(settings: { enabled: boolean; text: string }) {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const idToken = await getIdToken();
  const response = await fetch(`${API_URL.replace(/\/$/, "")}/greeting-settings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(settings),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Greeting settings could not be saved.");
  return {
    enabled: Boolean(result.enabled),
    text: String(result.text || ""),
    trigger: "first_inbound" as const,
  };
}

export type CustomerSubscription = {
  workspaceId: string;
  planId: string | null;
  status: "trialing" | "expired" | "active" | "past_due" | "canceled" | "inactive";
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  remainingSeconds: number;
  currentPeriodEndsAt: string | null;
  entitled: boolean;
};

export async function getCustomerSubscription(): Promise<CustomerSubscription> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const idToken = getAccessToken();
  if (!idToken) throw new Error("Please sign in again.");
  const response = await fetch(`${API_URL.replace(/\/$/, "")}/customer/subscription`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Subscription status could not be loaded.");
  if (typeof result.workspaceId !== "string" || typeof result.status !== "string" ||
      typeof result.entitled !== "boolean" || typeof result.remainingSeconds !== "number") {
    throw new Error("The server returned an invalid subscription response.");
  }
  return result as CustomerSubscription;
}


export async function getActiveCustomerWhatsAppTemplates(): Promise<{
  phoneNumberId: string;
  displayPhoneNumber: string | null;
  templates: CustomerWhatsAppTemplate[];
}> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const token = getAccessToken();
  if (!token) throw new Error("Please sign in again.");
  const workspaceResponse = await fetch(`${API_URL.replace(/\/$/, "")}/me/workspace`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const workspace = await workspaceResponse.json().catch(() => ({})) as {
    error?: string;
    whatsappNumbers?: Array<{ phoneNumberId: string; status: string; displayPhoneNumber?: string | null }>;
  };
  if (!workspaceResponse.ok) throw new Error(workspace.error || "Your workspace could not be loaded.");
  const active = (workspace.whatsappNumbers || []).find(
    (number) => number.status === "active" && /^\d{5,32}$/.test(number.phoneNumberId)
  );
  if (!active) throw new Error("Connect a WhatsApp Business number before loading templates.");
  return {
    phoneNumberId: active.phoneNumberId,
    displayPhoneNumber: active.displayPhoneNumber || null,
    templates: await getCustomerWhatsAppTemplates(active.phoneNumberId),
  };
}

export async function sendCustomerWhatsAppTemplate(input: {
  phoneNumberId: string;
  to: string;
  templateName: string;
  language: string;
  components?: Array<Record<string, unknown>>;
  clientMessageId?: string;
}) {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const token = getAccessToken();
  if (!token) throw new Error("Please sign in again to send templates.");
  if (!/^\d{5,32}$/.test(input.phoneNumberId) || !/^\+?\d{6,20}$/.test(input.to) ||
      !/^[a-z0-9_]{1,512}$/.test(input.templateName) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(input.language)) {
    throw new Error("Template details or recipient are invalid.");
  }
  const clientMessageId = input.clientMessageId || crypto.randomUUID();
  const response = await fetch(`${API_URL.replace(/\/$/, "")}/customer/send-template`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...input, clientMessageId }),
  });
  const result = await response.json().catch(() => ({})) as {
    success?: boolean; messageId?: string; pending?: boolean; error?: string; retryable?: boolean;
  };
  if (!response.ok) throw new WhatsAppSendError(result.error || "Template could not be sent.", result.retryable !== false);
  if (result.success !== true || (typeof result.messageId !== "string" && result.pending !== true)) {
    throw new Error("The server did not confirm the template send.");
  }
  return { success: true, messageId: result.messageId, pending: result.pending, clientMessageId };
}
