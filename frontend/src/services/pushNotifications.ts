import { getMessaging, getToken, isSupported, onMessage } from "@firebase/messaging";
import { auth, getFirebaseApp } from "../firebase/config";

const API_URL = import.meta.env.VITE_API_BASE_URL;
const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY;
const INSTALLATION_ID_KEY = "joy-inbox-push-installation-id";
type FirebaseWebConfig = {
  apiKey: string;
  projectId: string;
  messagingSenderId: string;
  appId: string;
};

function firebaseWebConfig(): FirebaseWebConfig {
  const options = getFirebaseApp().options;
  if (
    !options.apiKey ||
    !options.projectId ||
    !options.messagingSenderId ||
    !options.appId
  ) {
    throw new Error("Firebase Messaging configuration is incomplete.");
  }
  return {
    apiKey: options.apiKey,
    projectId: options.projectId,
    messagingSenderId: options.messagingSenderId,
    appId: options.appId,
  };
}

function getInstallationId(): string {
  let installationId = localStorage.getItem(INSTALLATION_ID_KEY);
  if (!installationId) {
    installationId = crypto.randomUUID();
    localStorage.setItem(INSTALLATION_ID_KEY, installationId);
  }
  return installationId;
}

async function authenticatedRequest(path: string, body: object): Promise<void> {
  if (!API_URL) {
    throw new Error("AWS API URL is not configured.");
  }
  const user = auth.currentUser;
  if (!user) {
    throw new Error("Please sign in again.");
  }
  const idToken = await user.getIdToken();
  const response = await fetch(`${API_URL.replace(/\/$/, "")}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(body),
  });
  const result = await response.json() as { error?: string };
  if (!response.ok) {
    throw new Error(result.error || "Push notification settings could not be updated.");
  }
}

async function getMessagingServiceWorker(): Promise<ServiceWorkerRegistration> {
  const config = firebaseWebConfig();
  const workerUrl = new URL(
    `${import.meta.env.BASE_URL}firebase-messaging-sw.js`,
    window.location.origin,
  );
  for (const [key, value] of Object.entries(config)) {
    workerUrl.searchParams.set(key, value);
  }
  return navigator.serviceWorker.register(workerUrl, {
    scope: import.meta.env.BASE_URL,
  });
}

async function requestFcmToken(): Promise<string> {
  if (!(await isSupported())) {
    throw new Error("Push notifications are not supported in this browser.");
  }
  if (!("serviceWorker" in navigator)) {
    throw new Error("This browser does not support service workers.");
  }
  if (!VAPID_KEY) {
    throw new Error("VITE_FIREBASE_VAPID_KEY is not configured.");
  }
  if (Notification.permission !== "granted") {
    throw new Error("Notification permission has not been granted.");
  }

  const serviceWorkerRegistration = await getMessagingServiceWorker();
  const token = await getToken(getMessaging(getFirebaseApp()), {
    vapidKey: VAPID_KEY,
    serviceWorkerRegistration,
  });
  if (!token) {
    throw new Error("Firebase did not return a device token.");
  }
  return token;
}

export async function listenForForegroundPushNotifications(): Promise<() => void> {
  if (
    !("Notification" in window) ||
    Notification.permission !== "granted" ||
    !(await isSupported())
  ) {
    return () => undefined;
  }

  const serviceWorkerRegistration = await getMessagingServiceWorker();
  return onMessage(getMessaging(getFirebaseApp()), (payload) => {
    const data = payload.data;
    if (
      data?.type !== "incoming_whatsapp_text" ||
      !data.chatId ||
      !data.messageId
    ) {
      return;
    }

    const target = new URL(import.meta.env.BASE_URL, window.location.origin);
    target.searchParams.set("chatId", data.chatId);
    target.searchParams.set("messageId", data.messageId);
    void serviceWorkerRegistration.showNotification(
      data.title || "New WhatsApp message",
      {
        body: data.body || "You have a new message.",
        tag: `whatsapp-${data.messageId}`,
        data: { url: target.href },
      },
    ).catch((error: unknown) => {
      console.error("Foreground push notification could not be displayed:", error);
    });
  });
}

export async function enablePushNotifications(): Promise<void> {
  if (!("Notification" in window)) {
    throw new Error("Notifications are not supported in this browser.");
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Notification permission is blocked in browser settings."
        : "Notification permission was not granted.",
    );
  }

  if (!(await isSupported())) {
    throw new Error("Push notifications are not supported in this browser.");
  }

  await syncPushToken();
}

export async function syncPushToken(): Promise<void> {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const token = await requestFcmToken();
  const installationId = getInstallationId();
  await authenticatedRequest("/fcm-tokens/register", { token, installationId });
}

export async function disablePushNotifications(): Promise<void> {
  const installationId = localStorage.getItem(INSTALLATION_ID_KEY);
  if (installationId) {
    await authenticatedRequest("/fcm-tokens/remove", { installationId });
  }
}
