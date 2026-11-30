import { useState } from "react";
import { Link } from "react-router-dom";
import { MessageCircle, ShieldCheck } from "lucide-react";
import { startSignup } from "../services/auth";

export default function Signup() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function handleSignup() {
    setLoading(true); setError("");
    try { await startSignup(); }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : "Account creation could not start.");
      setLoading(false);
    }
  }
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#eef2f3] px-4 py-8">
      <section className="w-full max-w-md rounded-2xl bg-white p-7 shadow-lg sm:p-9">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#075e54] text-white"><MessageCircle size={34} /></div>
          <h1 className="text-3xl font-bold text-[#075e54]">Start with JOY INBOX</h1>
          <p className="mt-2 text-sm text-gray-500">Create your secure customer account</p>
        </div>
        <div className="mb-6 rounded-xl bg-[#f0f8f6] p-4 text-sm text-[#075e54]">
          <p className="flex items-center gap-2 font-semibold"><ShieldCheck size={18} /> 7-day free trial</p>
          <p className="mt-1 text-[#496c66]">Your workspace will be created after you confirm your email. No payment is collected on this screen.</p>
        </div>
        {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</p>}
        <button type="button" onClick={handleSignup} disabled={loading} className="w-full rounded-xl bg-[#075e54] py-3 font-semibold text-white transition hover:bg-[#064c44] disabled:opacity-60">
          {loading ? "Opening secure account creation..." : "Create account"}
        </button>
        <p className="mt-6 text-center text-sm text-gray-600">Already have an account? <Link className="font-semibold text-[#075e54] hover:underline" to="/login">Sign in</Link></p>
      </section>
    </main>
  );
}
