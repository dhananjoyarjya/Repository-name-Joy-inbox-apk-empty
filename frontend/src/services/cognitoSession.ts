const COGNITO_DOMAIN = import.meta.env.VITE_COGNITO_DOMAIN || "https://ap-south-1lgkttd04s.auth.ap-south-1.amazoncognito.com";
const COGNITO_CLIENT_ID = import.meta.env.VITE_COGNITO_APP_CLIENT_ID || "79jc22fi35794gtpjjis6lh3k";
const REDIRECT_URI = import.meta.env.VITE_COGNITO_REDIRECT_URI || window.location.origin;

const SESSION_KEY = "joy-inbox-cognito-session";
const STATE_KEY = "joy-inbox-cognito-state";
const NONCE_KEY = "joy-inbox-cognito-nonce";
const VERIFIER_KEY = "joy-inbox-cognito-verifier";

type TokenClaims = {
  sub: string;
  aud: string;
  exp: number;
  nonce?: string;
  email?: string;
  name?: string;
  preferred_username?: string;
};

type CognitoSession = {
  idToken: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
};

export interface CognitoUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  getIdToken: () => Promise<string>;
}

function decodeClaims(token: string): TokenClaims {
  const part = token.split(".")[1];
  if (!part) throw new Error("Cognito returned an invalid ID token.");
  const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
  const decoded = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return JSON.parse(decoded) as TokenClaims;
}

function validateIdToken(token: string, expectedNonce?: string): TokenClaims {
  const claims = decodeClaims(token);
  if (claims.aud !== COGNITO_CLIENT_ID || typeof claims.sub !== "string" || !claims.sub || claims.exp <= Math.floor(Date.now() / 1000)) {
    throw new Error("This Cognito account is not authorized for Joy Inbox.");
  }
  if (expectedNonce && claims.nonce !== expectedNonce) {
    throw new Error("Cognito login verification failed. Please try again.");
  }
  return claims;
}

function readSession(): CognitoSession | null {
  const raw = sessionStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as CognitoSession;
    if (!session.idToken || !session.accessToken || !session.expiresAt) return null;
    const claims = decodeClaims(session.idToken);
    if (claims.aud !== COGNITO_CLIENT_ID || typeof claims.sub !== "string" || !claims.sub) throw new Error("Unexpected Cognito account.");
    return session;
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }
}

function writeSession(session: CognitoSession) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function notifyAuthChanged() {
  window.dispatchEvent(new Event("joy-inbox-auth-changed"));
}

function randomUrlSafe(length = 64): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function startCognitoAuthorization(path: "/oauth2/authorize" | "/signup"): Promise<void> {
  const verifier = randomUrlSafe(64);
  const state = randomUrlSafe(32);
  const nonce = randomUrlSafe(32);
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  sessionStorage.setItem(STATE_KEY, state);
  sessionStorage.setItem(NONCE_KEY, nonce);
  const challenge = await sha256Base64Url(verifier);
  const url = new URL(COGNITO_DOMAIN + path);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: COGNITO_CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope: "openid email phone",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  window.location.assign(url.toString());
}

export async function startCognitoLogin(): Promise<void> {
  await startCognitoAuthorization("/oauth2/authorize");
}

export async function startCognitoSignup(): Promise<void> {
  await startCognitoAuthorization("/signup");
}

export async function completeCognitoCallback(): Promise<void> {
  const currentUrl = new URL(window.location.href);
  const oauthError = currentUrl.searchParams.get("error");
  if (oauthError) {
    const description = currentUrl.searchParams.get("error_description");
    sessionStorage.removeItem(STATE_KEY);
    sessionStorage.removeItem(VERIFIER_KEY);
    sessionStorage.removeItem(NONCE_KEY);
    window.history.replaceState({}, document.title, currentUrl.pathname);
    throw new Error(description || `Cognito authorization failed (${oauthError}).`);
  }
  const code = currentUrl.searchParams.get("code");
  if (!code) return;
  const returnedState = currentUrl.searchParams.get("state");
  const expectedState = sessionStorage.getItem(STATE_KEY);
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  const nonce = sessionStorage.getItem(NONCE_KEY);
  sessionStorage.removeItem(STATE_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);
  sessionStorage.removeItem(NONCE_KEY);
  if (!returnedState || !expectedState || returnedState !== expectedState || !verifier || !nonce) {
    throw new Error("Cognito login state did not match. Please sign in again.");
  }

  const response = await fetch(COGNITO_DOMAIN + "/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: COGNITO_CLIENT_ID,
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    }),
  });
  const tokens = await response.json() as { id_token?: string; access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
  if (!response.ok || !tokens.id_token || !tokens.access_token) {
    throw new Error(tokens.error || "Cognito could not complete sign-in.");
  }
  validateIdToken(tokens.id_token, nonce);
  writeSession({
    idToken: tokens.id_token,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + Number(tokens.expires_in || 3600) * 1000,
  });
  window.history.replaceState({}, document.title, currentUrl.pathname);
  notifyAuthChanged();
}

async function refreshSession(session: CognitoSession): Promise<CognitoSession> {
  if (!session.refreshToken) throw new Error("Your sign-in has expired. Please sign in again.");
  const response = await fetch(COGNITO_DOMAIN + "/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: COGNITO_CLIENT_ID,
      refresh_token: session.refreshToken,
    }),
  });
  const tokens = await response.json() as { id_token?: string; access_token?: string; expires_in?: number; error?: string };
  if (!response.ok || !tokens.id_token || !tokens.access_token) {
    sessionStorage.removeItem(SESSION_KEY);
    notifyAuthChanged();
    throw new Error(tokens.error || "Your sign-in expired. Please sign in again.");
  }
  validateIdToken(tokens.id_token);
  const refreshed = {
    idToken: tokens.id_token,
    accessToken: tokens.access_token,
    refreshToken: session.refreshToken,
    expiresAt: Date.now() + Number(tokens.expires_in || 3600) * 1000,
  };
  writeSession(refreshed);
  return refreshed;
}

export async function getCognitoIdToken(): Promise<string> {
  let session = readSession();
  if (!session) throw new Error("Please sign in again.");
  if (session.expiresAt <= Date.now() + 60_000) session = await refreshSession(session);
  return session.idToken;
}

export function getCurrentCognitoUser(): CognitoUser | null {
  const session = readSession();
  if (!session) return null;
  let claims: TokenClaims;
  try {
    claims = decodeClaims(session.idToken);
    if (claims.aud !== COGNITO_CLIENT_ID || typeof claims.sub !== "string" || !claims.sub) return null;
  } catch { return null; }
  return {
    uid: claims.sub,
    email: claims.email || null,
    displayName: claims.name || claims.preferred_username || claims.email || null,
    photoURL: null,
    getIdToken: getCognitoIdToken,
  };
}

export async function initializeCognitoAuth(): Promise<CognitoUser | null> {
  await completeCognitoCallback();
  const session = readSession();
  if (!session) return null;
  await getCognitoIdToken();
  return getCurrentCognitoUser();
}

export function observeCognitoAuth(callback: (user: CognitoUser | null) => void): () => void {
  const notify = () => callback(getCurrentCognitoUser());
  window.addEventListener("joy-inbox-auth-changed", notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener("joy-inbox-auth-changed", notify);
    window.removeEventListener("storage", notify);
  };
}

export async function signOutCognito(): Promise<void> {
  sessionStorage.removeItem(SESSION_KEY);
  notifyAuthChanged();
  const url = new URL(COGNITO_DOMAIN + "/logout");
  url.search = new URLSearchParams({ client_id: COGNITO_CLIENT_ID, logout_uri: REDIRECT_URI }).toString();
  window.location.assign(url.toString());
}
