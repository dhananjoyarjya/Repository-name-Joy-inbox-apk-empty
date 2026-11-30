import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleX, Loader2, RefreshCw } from "lucide-react";
import {
  completeWhatsAppEmbeddedSignup,
  getWhatsAppBusinessConnection,
  type WhatsAppBusinessConnection
} from "../services/whatsapp";

type SignupDetails = {
  phoneNumberId: string;
  wabaId: string;
  businessId: string;
};

const META_APP_ID = import.meta.env.VITE_META_APP_ID;
const META_CONFIG_ID = import.meta.env.VITE_META_EMBEDDED_SIGNUP_CONFIG_ID;
const META_GRAPH_VERSION = import.meta.env.VITE_META_GRAPH_API_VERSION || "v27.0";

let sdkPromise: Promise<MetaFacebookSdk> | null = null;
let initializedSdk: MetaFacebookSdk | null = null;

function initializeFacebookSdk(): MetaFacebookSdk {
  if (initializedSdk) return initializedSdk;
  if (!window.FB) throw new Error("Meta's signup SDK did not initialize.");
  window.FB.init({
    appId: META_APP_ID,
    cookie: true,
    xfbml: false,
    version: META_GRAPH_VERSION
  });
  initializedSdk = window.FB;
  return initializedSdk;
}

function loadFacebookSdk(): Promise<MetaFacebookSdk> {
  if (window.FB) return Promise.resolve(initializeFacebookSdk());
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise((resolve, reject) => {
    const previousCallback = window.fbAsyncInit;
    window.fbAsyncInit = () => {
      try {
        previousCallback?.();
        resolve(initializeFacebookSdk());
      } catch (error) {
        reject(error);
      }
    };

    let script = document.getElementById("facebook-jssdk") as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = "facebook-jssdk";
      script.async = true;
      script.defer = true;
      script.src = "https://connect.facebook.net/en_US/sdk.js";
      document.body.appendChild(script);
    }
    script.addEventListener("error", () => reject(new Error("Meta's signup SDK could not be loaded.")), { once: true });
  });
  return sdkPromise;
}

function parseSignupMessage(value: unknown): { event: string; details?: SignupDetails } | null {
  let message = value;
  if (typeof message === "string") {
    try {
      message = JSON.parse(message) as unknown;
    } catch {
      return null;
    }
  }
  if (!message || typeof message !== "object") return null;
  const record = message as Record<string, unknown>;
  if (record.type !== "WA_EMBEDDED_SIGNUP") return null;
  const event = String(record.event || record.signal_type || "");
  const data = record.data && typeof record.data === "object"
    ? record.data as Record<string, unknown>
    : {};
  return {
    event,
    details: {
      phoneNumberId: String(data.phone_number_id || ""),
      wabaId: String(data.waba_id || ""),
      businessId: String(data.business_id || "")
    }
  };
}

function isFacebookOrigin(origin: string): boolean {
  try {
    const hostname = new URL(origin).hostname;
    return hostname === "facebook.com" || hostname.endsWith(".facebook.com");
  } catch {
    return false;
  }
}

export default function WhatsAppConnectionPanel() {
  const [connection, setConnection] = useState<WhatsAppBusinessConnection | null>(null);
  const [connectionError, setConnectionError] = useState("");
  const [sdkReady, setSdkReady] = useState(false);
  const [sdkError, setSdkError] = useState("");
  const [signupBusy, setSignupBusy] = useState(false);
  const [signupReady, setSignupReady] = useState(false);
  const [signupDetails, setSignupDetails] = useState<SignupDetails | null>(null);
  const [registrationPin, setRegistrationPin] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [saved, setSaved] = useState(false);
  const codeRef = useRef("");
  const detailsRef = useRef<SignupDetails | null>(null);
  const signupActiveRef = useRef(false);
  const timeoutRef = useRef<number | null>(null);

  async function refreshConnection() {
    setConnectionError("");
    try {
      setConnection(await getWhatsAppBusinessConnection());
    } catch (error) {
      setConnectionError(error instanceof Error ? error.message : "WhatsApp connection could not be loaded.");
    }
  }

  useEffect(() => {
    let active = true;
    void getWhatsAppBusinessConnection()
      .then((result) => { if (active) setConnection(result); })
      .catch((error: unknown) => {
        if (active) setConnectionError(error instanceof Error ? error.message : "WhatsApp connection could not be loaded.");
      });
    if (META_APP_ID && META_CONFIG_ID) {
      void loadFacebookSdk()
        .then(() => { if (active) setSdkReady(true); })
        .catch((error: unknown) => {
          if (active) setSdkError(error instanceof Error ? error.message : "Meta's signup SDK could not be loaded.");
        });
    }
    return () => {
      active = false;
      signupActiveRef.current = false;
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    };
  }, []);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (!signupActiveRef.current || !isFacebookOrigin(event.origin)) return;
      const message = parseSignupMessage(event.data);
      if (!message) return;
      if (message.event === "CANCEL" || message.event === "ERROR") {
        signupActiveRef.current = false;
        if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
        setSignupBusy(false);
        setActionError(message.event === "CANCEL" ? "WhatsApp signup was cancelled." : "Meta reported an error during WhatsApp signup.");
        return;
      }
      if (message.event !== "FINISH" || !message.details) return;

      detailsRef.current = message.details;
      setSignupDetails(message.details);
      if (codeRef.current) {
        signupActiveRef.current = false;
        if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
        setSignupReady(true);
        setSignupBusy(false);
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  async function startSignup() {
    if (!META_APP_ID || !META_CONFIG_ID) return;
    setActionError("");
    setSaved(false);
    setSignupBusy(true);
    setSignupReady(false);
    setSignupDetails(null);
    detailsRef.current = null;
    codeRef.current = "";
    signupActiveRef.current = true;
    try {
      const sdk = await loadFacebookSdk();
      timeoutRef.current = window.setTimeout(() => {
        signupActiveRef.current = false;
        setSignupBusy(false);
        setActionError("WhatsApp signup timed out. Please restart the flow.");
      }, 5 * 60 * 1000);
      sdk.login((response) => {
        const code = response.authResponse?.code;
        if (typeof code === "string" && code) {
          codeRef.current = code;
          if (detailsRef.current) {
            signupActiveRef.current = false;
            if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
            setSignupReady(true);
            setSignupBusy(false);
          }
          return;
        }
        signupActiveRef.current = false;
        if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
        setSignupBusy(false);
        setActionError("Meta did not return an authorization code. Restart WhatsApp signup.");
      }, {
        config_id: META_CONFIG_ID,
        response_type: "code",
        override_default_response_type: true,
        extras: {
          setup: {},
          featureType: "whatsapp_business_app_onboarding",
          sessionInfoVersion: "3"
        }
      });
    } catch (error) {
      signupActiveRef.current = false;
      setSignupBusy(false);
      setActionError(error instanceof Error ? error.message : "WhatsApp signup could not be started.");
    }
  }

  async function saveConnection() {
    if (!signupDetails || !codeRef.current || !/^\d{6}$/.test(registrationPin)) {
      setActionError("Complete Meta signup and enter the six-digit WhatsApp verification PIN.");
      return;
    }
    setSaving(true);
    setActionError("");
    setSaved(false);
    try {
      const result = await completeWhatsAppEmbeddedSignup({
        code: codeRef.current,
        ...signupDetails,
        registrationPin
      });
      setConnection(result.connection);
      setRegistrationPin("");
      setSignupDetails(null);
      detailsRef.current = null;
      codeRef.current = "";
      setSignupReady(false);
      setSaved(true);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "WhatsApp connection could not be completed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm" aria-labelledby="whatsapp-connection-heading">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 id="whatsapp-connection-heading" className="font-semibold text-gray-900">WhatsApp Business connection</h2>
          <p className="mt-1 text-sm text-gray-600">Connect a WhatsApp Business account owned by this workspace.</p>
        </div>
        <button type="button" className="rounded-lg border border-gray-300 p-2 text-gray-700 hover:bg-gray-50" onClick={() => void refreshConnection()} aria-label="Refresh WhatsApp connection">
          <RefreshCw size={16} />
        </button>
      </header>

      {connection && (
        <div className="rounded-lg bg-gray-50 p-3 text-sm">
          <p className="flex items-center gap-2 font-medium">
            {connection.connected ? <CircleCheck size={17} className="text-green-700" /> : <CircleX size={17} className="text-gray-500" />}
            {connection.connected ? "Connected" : "Not connected"}
          </p>
          {connection.connected && (
            <p className="mt-1 text-gray-600">
              {connection.displayPhoneNumber || connection.phoneNumberId}
              {connection.verifiedName ? ` · ${connection.verifiedName}` : ""}
            </p>
          )}
        </div>
      )}
      {connectionError && <p role="alert" className="text-sm text-red-700">{connectionError}</p>}

      {!META_APP_ID || !META_CONFIG_ID ? (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          Meta Embedded Signup is not configured. The platform owner must set the real `VITE_META_APP_ID` and `VITE_META_EMBEDDED_SIGNUP_CONFIG_ID` in Cloudflare Pages, and configure `META_APP_ID` plus `META_APP_SECRET` for Lambda. Do not use placeholder IDs.
        </p>
      ) : (
        <>
          {sdkError && <p role="alert" className="text-sm text-red-700">{sdkError}</p>}
          <button type="button" onClick={() => void startSignup()} disabled={!sdkReady || signupBusy || saving} className="rounded-lg bg-[#075e54] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60">
            {signupBusy ? <><Loader2 className="mr-2 inline animate-spin" size={16} />Waiting for Meta…</> : connection?.connected ? "Reconnect WhatsApp Business" : "Connect WhatsApp Business"}
          </button>
          {signupReady && signupDetails && (
            <div className="space-y-3 rounded-lg border border-gray-200 p-3">
              <p className="text-sm text-gray-700">
                Meta selected phone number {signupDetails.phoneNumberId} for WABA {signupDetails.wabaId}.
              </p>
              <label className="block text-sm font-medium text-gray-700">
                WhatsApp two-step verification PIN
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={registrationPin}
                  onChange={(event) => setRegistrationPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
                  aria-label="WhatsApp six-digit registration PIN"
                />
              </label>
              <button type="button" onClick={() => void saveConnection()} disabled={saving || registrationPin.length !== 6} className="rounded-lg bg-[#075e54] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
                {saving ? "Securing connection…" : "Finish connection"}
              </button>
            </div>
          )}
        </>
      )}
      {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
      {saved && <p role="status" className="text-sm text-green-700">WhatsApp Business connected for this workspace.</p>}
    </section>
  );
}
