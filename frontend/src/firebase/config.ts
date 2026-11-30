import { initializeApp, getApps, getApp } from "@firebase/app";
import { getCurrentCognitoUser } from "../services/cognitoSession";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const requiredMessagingKeys = ["apiKey", "projectId", "messagingSenderId", "appId"] as const;
const missingMessagingKeys = requiredMessagingKeys.filter((key) => !firebaseConfig[key]);
if (missingMessagingKeys.length > 0) {
  console.warn("Missing Firebase Cloud Messaging configuration:", missingMessagingKeys);
}

// Firebase is retained only as the browser SDK for Firebase Cloud Messaging delivery.
// Authentication, application data, files, and APIs use Amazon Cognito and AWS.
export const firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth = {
  get currentUser() {
    return getCurrentCognitoUser();
  },
};
