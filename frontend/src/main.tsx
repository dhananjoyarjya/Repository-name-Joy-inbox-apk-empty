import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
const root = ReactDOM.createRoot(document.getElementById("root")!);
const requiredConfig = {
  VITE_COGNITO_DOMAIN: import.meta.env.VITE_COGNITO_DOMAIN,
  VITE_COGNITO_CLIENT_ID: import.meta.env.VITE_COGNITO_CLIENT_ID,
  VITE_COGNITO_REDIRECT_URI: import.meta.env.VITE_COGNITO_REDIRECT_URI,
  VITE_COGNITO_LOGOUT_URI: import.meta.env.VITE_COGNITO_LOGOUT_URI,
  VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
};
const missingConfig = Object.entries(requiredConfig).filter(([, value]) => !value).map(([key]) => key);
function renderStartupError(message: string, details?: string[]) {
  root.render(<main className="flex min-h-screen items-center justify-center bg-[#eef2f3] px-4 py-8"><section className="w-full max-w-xl rounded-2xl bg-white p-7 shadow-lg"><h1 className="text-xl font-bold text-[#075e54]">JOY INBOX could not start</h1><p className="mt-3 text-sm text-gray-700">{message}</p>{details && <ul className="mt-3 list-inside list-disc space-y-1 text-sm text-gray-600">{details.map((detail) => <li key={detail}>{detail}</li>)}</ul>}</section></main>);
}
if (missingConfig.length) renderStartupError("Cognito and AWS API environment variables are missing. Configure them in Cloudflare Pages and local environment.", missingConfig);
else import("./App").then(({ default: App }) => root.render(<React.StrictMode><App /></React.StrictMode>)).catch((error: unknown) => {
  console.error("JOY INBOX startup failed:", error);
  renderStartupError("The app failed while loading. Check the browser console.");
});
