import { initializeApp, getApps, type FirebaseApp } from "@firebase/app";
import { getCurrentCognitoUser } from "../services/cognitoSession";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const requiredMessagingKeys = ["apiKey", "projectId", "messagingSenderId", "appId"] as const;

// Firebase is retained only as the browser SDK for Firebase Cloud Messaging delivery.
// Authentication, application data, files, and APIs use Amazon Cognito and AWS.
let firebaseApp: FirebaseApp | undefined;

export function getFirebaseApp(): FirebaseApp {
  if (firebaseApp) return firebaseApp;

  const missingMessagingKeys = requiredMessagingKeys.filter((key) => !firebaseConfig[key]);
  if (missingMessagingKeys.length > 0) {
    throw new Error(
      `Firebase Messaging configuration is incomplete. Missing: ${missingMessagingKeys.join(", ")}.`
    );
  }

  firebaseApp =
    getApps().find((app) => app.name === "[DEFAULT]") ?? initializeApp(firebaseConfig);
  return firebaseApp;
}

export const auth = {
  get currentUser() {
    return getCurrentCognitoUser();
  },
};
