import { auth } from "../firebase/config";

const API_URL = import.meta.env.VITE_API_BASE_URL;

export type WorkflowAction =
  | { type: "set_status"; status: "open" | "pending" | "resolved" }
  | { type: "add_tag"; tag: string }
  | { type: "send_text"; text: string };

export interface InboxWorkflow {
  id: string;
  name: string;
  enabled: boolean;
  trigger: "incoming_message";
  keyword: string;
  action: WorkflowAction;
  createdAt: string;
  updatedAt: string;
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
  if (!response.ok) throw new Error(result.error || "Automation request failed.");
  return result as T;
}

export async function loadWorkflows() {
  const result = await request<{ workflows: InboxWorkflow[] }>("/workflows");
  return result.workflows;
}

export function saveWorkflow(workflow: Omit<InboxWorkflow, "id" | "createdAt" | "updatedAt"> & { workflowId?: string }) {
  return request<{ success: boolean; workflow: InboxWorkflow }>("/workflows", "POST", workflow);
}

export function deleteWorkflow(workflowId: string) {
  return request<{ success: boolean }>("/workflows", "DELETE", { workflowId });
}
