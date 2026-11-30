import { auth } from "../firebase/config";

const API_URL = import.meta.env.VITE_API_BASE_URL;

export interface TeamMember {
  sub: string;
  email: string;
  role: "admin" | "agent";
  status: "active" | "disabled";
  invitedAt: string;
  disabledAt?: string;
}

async function request<T>(method = "GET", body?: unknown): Promise<T> {
  if (!API_URL) throw new Error("AWS API URL is not configured.");
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again.");
  const token = await user.getIdToken();
  const response = await fetch(API_URL.replace(/\/$/, "") + "/team-members", {
    method,
    headers: {
      Authorization: "Bearer " + token,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Team request failed.");
  return result as T;
}

export async function loadTeamMembers() {
  const result = await request<{ members: TeamMember[] }>();
  return result.members;
}

export function inviteTeamMember(email: string, role: "admin" | "agent") {
  return request<{ success: boolean; member: TeamMember }>("POST", { email, role });
}

export function deactivateTeamMember(memberSub: string) {
  return request<{ success: boolean }>("DELETE", { memberSub });
}
