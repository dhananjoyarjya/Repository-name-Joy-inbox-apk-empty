import { useState } from "react";
import { Link } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import { startLogin } from "../services/auth";
export default function Login() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function handleLogin() {
    setLoading(true); setError("");
    try { await startLogin(); }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : "Login could not start.");
      setLoading(false);
    }
  }
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#eef2f3] px-4 py-8">
      <section className="w-full max-w-md rounded-2xl bg-white p-7 shadow-lg sm:p-9">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#075e54] text-white"><MessageCircle size={34} /></div>
          <h1 className="text-3xl font-bold text-[#075e54]">JOY INBOX</h1>
          <p className="mt-2 text-sm text-gray-500">Sign in securely to your customer workspace</p>
        </div>
        {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</p>}
        <button type="button" onClick={handleLogin} disabled={loading} className="w-full rounded-xl bg-[#075e54] py-3 font-semibold text-white transition hover:bg-[#064c44] disabled:opacity-60">
          {loading ? "Redirecting to secure sign in..." : "Continue with Cognito"}
        </button>
        <p className="mt-6 text-center text-sm text-gray-600">New to Joy Inbox? <Link className="font-semibold text-[#075e54] hover:underline" to="/signup">Create your account</Link></p>
        <p className="mt-6 text-center text-xs text-gray-400">Secure sign-in · JOY INBOX</p>
      </section>
    </main>
  );
}
