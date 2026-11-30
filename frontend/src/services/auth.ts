import {
  getCurrentCognitoUser,
  initializeCognitoAuth,
  observeCognitoAuth,
  signOutCognito,
  startCognitoLogin,
  startCognitoSignup,
  type CognitoUser,
} from "./cognitoSession";

export type { CognitoUser as User };

export async function loginWithCognito(): Promise<void> {
  await startCognitoLogin();
}

export async function signupWithCognito(): Promise<void> {
  await startCognitoSignup();
}

export async function logout(): Promise<void> {
  await signOutCognito();
}

export function observeAuth(callback: (user: CognitoUser | null) => void) {
  return observeCognitoAuth(callback);
}

export async function initializeAuth(): Promise<CognitoUser | null> {
  return initializeCognitoAuth();
}

export function currentUser(): CognitoUser | null {
  return getCurrentCognitoUser();
}
