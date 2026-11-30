import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Loader2, MessageCircle, ShieldCheck } from "lucide-react";
import { connectCustomerWhatsApp } from "../services/whatsapp";

type MetaLoginResponse = {
  authResponse?: { code?: string };
  status?: string;
};
type MetaSdk = {
  init: (options: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }) => void;
  login: (callback: (response: MetaLoginResponse) => void, options: Record<string, unknown>) => void;
};
declare global {
  interface Window { FB?: MetaSdk; fbAsyncInit?: () => void; }
}

const APP_ID = import.meta.env.VITE_META_APP_ID as string | undefined;
const CONFIG_ID = import.meta.env.VITE_META_EMBEDDED_SIGNUP_CONFIG_ID as string | undefined;
const GRAPH_VERSION = (import.meta.env.VITE_META_GRAPH_VERSION as string | undefined) || "v26.0";

function readSignupEvent(raw: unknown): { wabaId?: string; phoneNumberId?: string } {
  let data = raw;
  if (typeof data === "string") {
    try { data = JSON.parse(data) as unknown; } catch { return {}; }
  }
  if (!data || typeof data !== "object") return {};
  const root = data as Record<string, unknown>;
  if (root.type !== "WA_EMBEDDED_SIGNUP" || root.event !== "FINISH") return {};
  const nested = root.data && typeof root.data === "object" ? root.data as Record<string, unknown> : {};
  const wabaId = nested.waba_id ?? nested.wabaId ?? root.waba_id ?? root.wabaId;
  const phoneNumberId = nested.phone_number_id ?? nested.phoneNumberId ?? root.phone_number_id ?? root.phoneNumberId;
  return {
    ...(typeof wabaId === "string" ? { wabaId } : {}),
    ...(typeof phoneNumberId === "string" ? { phoneNumberId } : {}),
  };
}

export default function ConnectWhatsApp() {
  const [sdkReady, setSdkReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const signupAssets = useRef<{ wabaId?: string; phoneNumberId?: string }>({});

  useEffect(() => {
    if (!APP_ID || !/^\d{5,32}$/.test(APP_ID)) return;
    const existing = document.getElementById("facebook-jssdk");
    window.fbAsyncInit = () => {
      window.FB?.init({ appId: APP_ID, autoLogAppEvents: true, xfbml: false, version: GRAPH_VERSION });
      setSdkReady(Boolean(window.FB));
    };
    if (window.FB) {
      window.fbAsyncInit();
    } else if (!existing) {
      const script = document.createElement("script");
      script.id = "facebook-jssdk";
      script.async = true;
      script.defer = true;
      script.crossOrigin = "anonymous";
      script.src = "https://connect.facebook.net/en_US/sdk.js";
      script.onerror = () => setError("Meta login SDK could not be loaded. Check the network and try again.");
      document.head.appendChild(script);
    }
    return () => { window.fbAsyncInit = undefined; };
  }, []);

  async function handleConnect() {
    setError("");
    setSuccess("");
    if (!APP_ID || !/^\d{5,32}$/.test(APP_ID) || !CONFIG_ID || !/^\d{5,32}$/.test(CONFIG_ID)) {
      setError("Meta App ID and Embedded Signup Configuration ID must be configured in Cloudflare Pages environment variables.");
      return;
    }
    if (!window.FB || !sdkReady) {
      setError("Meta login is still loading. Please try again in a moment.");
      return;
    }
    setLoading(true);
    signupAssets.current = {};
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== "https://www.facebook.com" && event.origin !== "https://web.facebook.com") return;
      const assets = readSignupEvent(event.data);
      signupAssets.current = { ...signupAssets.current, ...assets };
    };
    window.addEventListener("message", onMessage);
    window.FB.login(async (response) => {
      if (!response.authResponse?.code) {
        window.removeEventListener("message", onMessage);
        setLoading(false);
        setError("Meta signup was cancelled or did not return an authorization code.");
        return;
      }
      const assets = signupAssets.current;
      window.removeEventListener("message", onMessage);
      if (!assets.wabaId || !assets.phoneNumberId) {
        setLoading(false);
        setError("Meta did not return the WhatsApp Business Account and phone number IDs. Reopen signup and complete all steps.");
        return;
      }
      try {
        const result = await connectCustomerWhatsApp({
          code: response.authResponse.code,
          wabaId: assets.wabaId,
          phoneNumberId: assets.phoneNumberId,
        });
        setSuccess(`Connected ${result.displayPhoneNumber || result.phoneNumberId} successfully.`);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "WhatsApp account could not be connected.");
      } finally {
        setLoading(false);
      }
    }, {
      config_id: CONFIG_ID,
      auth_type: "rerequest",
      response_type: "code",
      override_default_response_type: true,
      extras: {},
    });
  }

  return (
    <main className="min-h-screen bg-[#eef2f3] px-4 py-8">
      <section className="mx-auto max-w-xl rounded-2xl bg-white p-6 shadow-lg sm:p-9">
        <Link to="/" className="mb-6 inline-flex items-center gap-2 text-sm font-medium text-[#075e54] hover:underline"><ArrowLeft size={17} /> Back to Joy Inbox</Link>
        <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e8f5f1] text-[#075e54]"><MessageCircle size={30} /></div>
        <h1 className="text-2xl font-bold text-gray-900">Connect your WhatsApp Business</h1>
        <p className="mt-2 text-sm leading-6 text-gray-600">Connect your own Meta Business Portfolio and WhatsApp number. Your access token is stored securely on the Joy Inbox server, not in your browser.</p>
        <div className="my-6 rounded-xl bg-[#f0f8f6] p-4 text-sm text-[#315d55]">
          <p className="flex items-center gap-2 font-semibold"><ShieldCheck size={18} /> Secure Meta authorization</p>
          <ul className="mt-2 list-disc space-y-1 pl-5"><li>Sign in with the Facebook account that manages your business</li><li>Select or create your WhatsApp Business Account</li><li>Choose and verify the phone number to connect</li></ul>
        </div>
        {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {success && <p role="status" className="mb-4 flex items-center gap-2 rounded-lg bg-green-50 p-3 text-sm text-green-800"><CheckCircle2 size={18} /> {success}</p>}
        <button type="button" onClick={handleConnect} disabled={loading || !sdkReady} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#075e54] px-4 py-3 font-semibold text-white transition hover:bg-[#064c44] disabled:cursor-not-allowed disabled:opacity-60">
          {loading || !sdkReady ? <Loader2 size={18} className="animate-spin" /> : <MessageCircle size={18} />}
          {loading ? "Connecting securely..." : sdkReady ? "Continue with Meta" : "Loading Meta login..."}
        </button>
        <p className="mt-4 text-xs leading-5 text-gray-500">If Meta setup is not yet approved, only accounts added as app roles or testers may be able to complete signup.</p>
      </section>
    </main>
  );
}
