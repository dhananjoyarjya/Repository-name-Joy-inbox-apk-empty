import { useState } from "react";
import { ShieldCheck, MessageCircle } from "lucide-react";
import { loginWithCognito, signupWithCognito } from "../services/auth";

export default function Login() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSignup() {\n    setError("");\n    setLoading(true);\n    try { await signupWithCognito(); }\n    catch (signupError) {\n      console.error("Cognito sign-up could not start:", signupError);\n      setError(signupError instanceof Error ? signupError.message : "Account creation could not start. Please try again.");\n      setLoading(false);\n    }\n  }\n\n  async function handleLogin() {
    setError("");
    setLoading(true);
    try {
      await loginWithCognito();
    } catch (loginError) {
      console.error("Cognito sign-in could not start:", loginError);
      setError(loginError instanceof Error ? loginError.message : "Sign-in could not start. Please try again.");
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#eef2f3] px-4 py-8">
      <section className="w-full max-w-md rounded-2xl bg-white p-7 text-center shadow-lg sm:p-9">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#075e54] text-white">
          <MessageCircle size={34} />
        </div>
        <h1 className="text-3xl font-bold text-[#075e54]">JOY INBOX</h1>
        <p className="mt-2 text-sm text-gray-500">Create or access your customer messaging workspace</p>

        {error && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</p>}

        <button
          type="button"
          onClick={handleLogin}
          disabled={loading}
          className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-[#075e54] py-3 font-semibold text-white transition hover:bg-[#064c44] disabled:opacity-60"
        >
          <ShieldCheck size={18} />
          {loading ? "Connecting to secure sign-in..." : "Continue with Amazon Cognito"}
        </button>

        <p className="mt-6 text-center text-xs text-gray-400">
          Private owner access · JOY INBOX
        </p>
      </section>
    </main>
  );
}
