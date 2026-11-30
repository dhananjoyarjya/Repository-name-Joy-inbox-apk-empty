import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Loader2, MessageCircle } from "lucide-react";
import { getSubscriptionOverview, startFreeTrial, createRazorpaySubscription, verifyRazorpayCheckout, type SubscriptionOverview, type SubscriptionPlan } from "../services/subscription";

function formatStorage(bytes: number) {
  return bytes >= 1024 ** 3 ? `${bytes / 1024 ** 3} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

export default function SubscriptionPage() {
  const navigate = useNavigate();
  const [overview, setOverview] = useState<SubscriptionOverview | null>(null);
  const [selected, setSelected] = useState("lite");
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getSubscriptionOverview().then((data) => {
      if (!active) return;
      setOverview(data);
      if (data.subscription && ["trialing", "active"].includes(data.subscription.status)) {
        navigate("/", { replace: true });
      }
    }).catch((requestError) => {
      if (active) setError(requestError instanceof Error ? requestError.message : "Plans could not be loaded.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [navigate]);

  async function handleStartTrial() {
    setError("");
    setStarting(true);
    try {
      await startFreeTrial(selected);
      navigate("/", { replace: true });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The free trial could not be started.");
      setStarting(false);
    }
  }

  async function handlePaidCheckout() {
    setError("");
    setStarting(true);
    try {
      const result = await createRazorpaySubscription(selected, "monthly");
      const Razorpay = window.Razorpay;
      if (!Razorpay) {
        throw new Error("Razorpay Checkout could not load. Contact support and do not retry payment.");
      }
      await new Promise<void>((resolve, reject) => {
        const checkout = new Razorpay({
          key: result.keyId,
          subscription_id: result.subscriptionId,
          name: "JOY INBOX",
          description: selected + " monthly subscription",
          handler: async (response) => {
            try {
              await verifyRazorpayCheckout(result.subscriptionId, response.razorpay_payment_id, response.razorpay_signature);
              resolve();
            } catch (verificationError) {
              reject(verificationError);
            }
          },
          modal: { ondismiss: () => reject(new Error("Payment checkout was cancelled.")) }
        });
        checkout.open();
      });
      navigate("/", { replace: true });
    } catch (checkoutError) {
      setError(checkoutError instanceof Error ? checkoutError.message : "Payment checkout could not be completed.");
      setStarting(false);
    }
  }

  if (loading) return <main className="flex min-h-screen items-center justify-center"><Loader2 className="animate-spin text-[#075e54]" /></main>;
  if (!overview) return <main className="mx-auto max-w-lg p-8 text-center"><p className="text-red-600">{error || "Plans are unavailable."}</p></main>;

  return (
    <main className="min-h-screen bg-[#f3f6f5] px-4 py-10">
      <div className="mx-auto max-w-6xl">
        <header className="mb-9 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#075e54] text-white"><MessageCircle size={28} /></div>
          <h1 className="text-3xl font-bold text-gray-900">Choose your Joy Inbox plan</h1>
          <p className="mt-2 text-gray-600">Start with a 7-day free trial. Connect your own WhatsApp Business account after choosing a plan.</p>
        </header>

        {error && <p role="alert" className="mx-auto mb-5 max-w-2xl rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        {overview.eligibility.trialAvailable && !overview.subscription ? (
          <>
            <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-5">
              {overview.plans.map((plan: SubscriptionPlan) => (
                <button key={plan.id} type="button" onClick={() => setSelected(plan.id)} className={`rounded-2xl border bg-white p-5 text-left shadow-sm transition ${selected === plan.id ? "border-[#075e54] ring-2 ring-[#075e54]" : "border-gray-200 hover:border-gray-400"}`}>
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-bold text-gray-900">{plan.name}</h2>
                    {selected === plan.id && <Check className="text-[#075e54]" size={19} />}
                  </div>
                  <p className="mt-3 text-2xl font-bold text-[#075e54]">₹{plan.monthlyPriceInr}<span className="text-xs font-normal text-gray-500"> / month</span></p>
                  <p className="mt-1 text-xs text-gray-500">₹{plan.annualPriceInr} yearly</p>
                  <ul className="mt-5 space-y-2 text-sm text-gray-700">
                    <li>{plan.trialMessageQuota.toLocaleString("en-IN")} trial messages</li>
                    <li>{plan.agentLimit} team agent{plan.agentLimit === 1 ? "" : "s"}</li>
                    <li>{formatStorage(plan.storageBytes)} storage</li>
                    <li>{Math.round(plan.retentionDays / 30)} months retention</li>
                  </ul>
                </button>
              ))}
            </div>
            <div className="mt-8 text-center">
              <button type="button" onClick={handleStartTrial} disabled={starting} className="rounded-xl bg-[#075e54] px-8 py-3 font-semibold text-white shadow-sm hover:bg-[#064c44] disabled:opacity-60">
                {starting ? "Starting your free trial..." : "Start my 7-day free trial"}
              </button>
              <p className="mt-3 text-xs text-gray-500">No overage. Outbound messaging stops when the trial quota or trial period ends. Incoming messages remain available.</p>
            </div>
          </>
        ) : (
          <div className="mx-auto max-w-xl rounded-2xl border border-gray-200 bg-white p-7 text-center shadow-sm">
            <h2 className="text-xl font-semibold text-gray-900">Your free trial has already been used</h2>
            <p className="mt-2 text-sm text-gray-600">Choose a monthly paid plan to resume outbound messaging.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {overview.plans.map((plan) => (
                <button key={plan.id} type="button" onClick={() => setSelected(plan.id)} className={`rounded-lg border px-3 py-2 text-sm ${selected === plan.id ? "border-[#075e54] bg-[#edf7f5] text-[#075e54]" : "border-gray-300 text-gray-700"}`}>
                  {plan.name} · ₹{plan.monthlyPriceInr}/month
                </button>
              ))}
            </div>
            <button type="button" onClick={handlePaidCheckout} disabled={starting} className="mt-5 rounded-xl bg-[#075e54] px-7 py-3 font-semibold text-white disabled:opacity-60">
              {starting ? "Opening checkout..." : "Continue with Razorpay"}
            </button>
            <p className="mt-4 text-sm font-medium text-gray-700">Your incoming WhatsApp messages can continue to be received.</p>
          </div>
        )}
      </div>
    </main>
  );
}
