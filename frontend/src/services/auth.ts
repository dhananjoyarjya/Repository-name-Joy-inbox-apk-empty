export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

type TokenResponse = { access_token: string; id_token: string; expires_in: number; token_type: string };
const DOMAIN = import.meta.env.VITE_COGNITO_DOMAIN?.replace(/\/$/, "");
const CLIENT_ID = import.meta.env.VITE_COGNITO_CLIENT_ID;
const REDIRECT_URI = import.meta.env.VITE_COGNITO_REDIRECT_URI;
const LOGOUT_URI = import.meta.env.VITE_COGNITO_LOGOUT_URI;
const TOKEN_KEY = "joyinbox.cognito.tokens";
const STATE_KEY = "joyinbox.cognito.state";
const VERIFIER_KEY = "joyinbox.cognito.verifier";

function config() {
  if (!DOMAIN || !CLIENT_ID || !REDIRECT_URI || !LOGOUT_URI) {
    throw new Error("Cognito configuration is missing.");
  }
}
function base64Url(bytes: Uint8Array) {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function sha256(value: string) {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}
function decodeJwt(token: string): Record<string, unknown> {
  const payload = token.split(".")[1];
  if (!payload) throw new Error("Invalid Cognito token.");
  return JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
}
export function getAccessToken(): string {
  const raw = sessionStorage.getItem(TOKEN_KEY);
  if (!raw) throw new Error("Please sign in again.");
  const tokens = JSON.parse(raw) as TokenResponse & { expiresAt: number };
  if (!tokens.access_token || Date.now() >= tokens.expiresAt) {
    sessionStorage.removeItem(TOKEN_KEY);
    throw new Error("Your session expired. Please sign in again.");
  }
  return tokens.access_token;
}
export function getCurrentUser(): AuthUser | null {
  const raw = sessionStorage.getItem(TOKEN_KEY);
  if (!raw) return null;
  try {
    const tokens = JSON.parse(raw) as TokenResponse & { expiresAt: number };
    if (Date.now() >= tokens.expiresAt) return null;
    const claims = decodeJwt(tokens.id_token);
    const sub = claims.sub;
    if (typeof sub !== "string") return null;
    return {
      uid: sub,
      email: typeof claims.email === "string" ? claims.email : null,
      displayName: typeof claims.name === "string" ? claims.name : null,
      photoURL: null,
    };
  } catch { return null; }
}
export async function loginWithEmail(_email?: string, _password?: string): Promise<void> {
  return startLogin();
}
export async function loginWithGoogle(): Promise<void> {
  return startLogin();
}
export async function startLogin(): Promise<void> {
  startHostedAuth("/login");
}

export async function startSignup(): Promise<void> {
  startHostedAuth("/signup");
}

async function startHostedAuth(path: "/login" | "/signup"): Promise<void> {
  config();
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64Url(crypto.getRandomValues(new Uint8Array(24)));
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  sessionStorage.setItem(STATE_KEY, state);
  const challenge = await sha256(verifier);
  const url = new URL(`${DOMAIN}/oauth2/authorize`);
  url.search = new URLSearchParams({
    client_id: CLIENT_ID!, response_type: "code", scope: "email openid phone",
    redirect_uri: REDIRECT_URI!, code_challenge_method: "S256",
    code_challenge: challenge, state,
    ...(path === "/signup" ? { screen_hint: "signup" } : {}),
  }).toString();
  window.location.assign(url.toString());
}
export async function completeLogin(): Promise<void> {
  config();
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  if (!code) return;
  const returnedState = params.get("state");
  const expectedState = sessionStorage.getItem(STATE_KEY);
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  sessionStorage.removeItem(STATE_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);
  if (!returnedState || !expectedState || returnedState !== expectedState || !verifier) {
    throw new Error("Cognito login state validation failed. Please sign in again.");
  }
  const response = await fetch(`${DOMAIN}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: CLIENT_ID!,
      code, redirect_uri: REDIRECT_URI!, code_verifier: verifier,
    }),
  });
  if (!response.ok) throw new Error("Cognito could not complete sign-in.");
  const tokens = await response.json() as TokenResponse;
  if (!tokens.access_token || !tokens.id_token || !tokens.expires_in) {
    throw new Error("Cognito returned an incomplete login response.");
  }
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ ...tokens, expiresAt: Date.now() + tokens.expires_in * 1000 }));
  window.history.replaceState({}, document.title, window.location.pathname);
}
export async function logout(): Promise<void> {
  config();
  sessionStorage.removeItem(TOKEN_KEY);
  const url = new URL(`${DOMAIN}/logout`);
  url.search = new URLSearchParams({ client_id: CLIENT_ID!, logout_uri: LOGOUT_URI! }).toString();
  window.location.assign(url.toString());
}
