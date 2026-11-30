import { useEffect, useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { getSubscriptionOverview } from "../services/subscription";

export default function SubscriptionGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"loading" | "allowed" | "plans" | "error">("loading");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getSubscriptionOverview().then((data) => {
      if (!active) return;
      if (data.legacyWorkspace || (data.subscription && ["trialing", "active"].includes(data.subscription.status))) setState("allowed");
      else setState("plans");
    }).catch((requestError) => {
      if (!active) return;
      setError(requestError instanceof Error ? requestError.message : "Subscription status could not be checked.");
      setState("error");
    });
    return () => { active = false; };
  }, []);

  if (state === "loading") return <main className="flex min-h-screen items-center justify-center"><Loader2 className="animate-spin text-[#075e54]" /></main>;
  if (state === "plans") return <Navigate to="/plans" replace />;
  if (state === "error") return <main className="flex min-h-screen items-center justify-center px-5"><div className="max-w-md text-center"><p className="text-red-700">{error}</p><button type="button" className="mt-4 rounded-lg bg-[#075e54] px-4 py-2 text-white" onClick={() => window.location.reload()}>Retry</button></div></main>;
  return <>{children}</>;
}
