import { useEffect, useRef, useState, type FormEvent } from "react";
import { CircleCheck, Loader2, MessageCircle, RefreshCw } from "lucide-react";
import {
  completeTenantWhatsAppSignup,
  getTenantWhatsAppConnection,
  type WhatsAppConnection
} from "../services/whatsapp";

const META_APP_ID = import.meta.env.VITE_META_APP_ID || "";
const META_CONFIG_ID = import.meta.env.VITE_META_EMBEDDED_SIGNUP_CONFIG_ID || "";
const META_GRAPH_VERSION = import.meta.env.VITE_META_GRAPH_API_VERSION || "v27.0";
const META_SIGNUP_CONFIGURED = /^\d{5,30}$/.test(META_APP_ID) && /^\d{5,30}$/.test(META_CONFIG_ID);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export default function WhatsAppSignup() {
  const [connection, setConnection] = useState<WhatsAppConnection | null>(null);
  const [loadingConnection, setLoadingConnection] = useState(true);
  const [sdkReady, setSdkReady] = useState(false);
  const [signupBusy, setSignupBusy] = useState(false);
  const [signupCode, setSignupCode] = useState("");
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [wabaId, setWabaId] = useState("");
  const [businessId, setBusinessId] = useState("");
  const [registrationPin, setRegistrationPin] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const signupInProgress = useRef(false);

  useEffect(() => {
    let active = true;
    void getTenantWhatsAppConnection()
      .then((result) => { if (active) setConnection(result); })
      .catch((requestError) => { if (active) setError(requestError instanceof Error ? requestError.message : "WhatsApp connection could not be loaded."); })
      .finally(() => { if (active) setLoadingConnection(false); });

    if (!META_SIGNUP_CONFIGURED) return () => { active = false; };

    const initializeSdk = () => {
      if (!window.FB) {
        if (active) setError("Meta Signup SDK did not initialize. Reload this page and try again.");
        return;
      }
      try {
        window.FB.init({ appId: META_APP_ID, xfbml: false, version: META_GRAPH_VERSION });
        if (active) setSdkReady(true);
      } catch (sdkError) {
        if (active) setError(sdkError instanceof Error ? sdkError.message : "Meta Signup SDK could not be initialized.");
      }
    };

    if (window.FB) {
      initializeSdk();
    } else {
      window.fbAsyncInit = initializeSdk;
      const existingScript = document.getElementById("facebook-jssdk") as HTMLScriptElement | null;
      if (!existingScript) {
        const script = document.createElement("script");
        script.id = "facebook-jssdk";
        script.src = "https://connect.facebook.net/en_US/sdk.js";
        script.async = true;
        script.onerror = () => { if (active) setError("Meta Signup SDK could not be loaded."); };
        document.head.appendChild(script);
      }
    }

    function handleMetaMessage(event: MessageEvent) {
      if (event.origin !== "https://www.facebook.com" || !signupInProgress.current) return;
      let payload: unknown = event.data;
      if (typeof payload === "string") {
        try { payload = JSON.parse(payload); } catch { return; }
      }
      if (!isRecord(payload) || payload.type !== "WA_EMBEDDED_SIGNUP") return;
      const eventName = String(payload.event || "");
      const data = isRecord(payload.data) ? payload.data : {};
      if (eventName === "FINISH") {
        setPhoneNumberId(String(data.phone_number_id || ""));
        setWabaId(String(data.waba_id || ""));
        setBusinessId(String(data.business_id || ""));
        signupInProgress.current = false;
        setNotice("Meta returned the selected WhatsApp account. Enter its six-digit registration PIN to finish connecting.");
      } else if (eventName === "CANCEL" || eventName === "ERROR") {
        signupInProgress.current = false;
        setError(String(data.error_message || "Meta signup was cancelled or could not be completed."));
      }
    }

    window.addEventListener("message", handleMetaMessage);
    return () => {
      active = false;
      signupInProgress.current = false;
      window.removeEventListener("message", handleMetaMessage);
    };
  }, []);

  function startSignup() {
    setError("");
    setNotice("");
    setSignupCode("");
    setPhoneNumberId("");
    setWabaId("");
    setBusinessId("");
    setRegistrationPin("");
    if (!window.FB || !sdkReady) {
      setError("Meta Signup is still loading. Please wait and try again.");
      return;
    }
    signupInProgress.current = true;
    try {
      window.FB.login((response) => {
        const code = response.authResponse?.code;
        if (typeof code === "string" && code.length > 0) {
          setSignupCode(code);
          setNotice("Meta authorization received. Complete the selected-account step and enter the registration PIN.");
        } else {
          signupInProgress.current = false;
          setError("Meta signup did not return an authorization code. Please try again.");
        }
      }, {
        config_id: META_CONFIG_ID,
        response_type: "code",
        override_default_response_type: true,
        extras: {
          setup: {},
          feature: "whatsapp_embedded_signup",
          sessionInfoVersion: 3
        }
      });
    } catch (sdkError) {
      signupInProgress.current = false;
      setError(sdkError instanceof Error ? sdkError.message : "Meta signup could not be started.");
    }
  }

  async function finishSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!signupCode || !phoneNumberId || !wabaId) {
      setError("Complete the Meta signup popup before submitting the connection.");
      return;
    }
    if (!/^\d{6}$/.test(registrationPin)) {
      setError("Enter the six-digit WhatsApp two-step verification PIN.");
      return;
    }
    setSignupBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await completeTenantWhatsAppSignup({
        code: signupCode,
        phoneNumberId,
        wabaId,
        businessId,
        registrationPin
      });
      setConnection(result);
      setSignupCode("");
      setRegistrationPin("");
      setNotice("WhatsApp Business is connected to this Joy Inbox workspace.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "WhatsApp Business could not be connected.");
    } finally {
      setSignupBusy(false);
    }
  }

  return (
    <section className="whatsapp-signup">
      <header>
        <h3><MessageCircle size={17} /> WhatsApp Business account</h3>
        {connection?.connected && <span className="whatsapp-connected"><CircleCheck size={15} /> Connected</span>}
      </header>
      {loadingConnection ? (
        <p className="helper-text"><Loader2 className="spin" size={15} /> Loading workspace connection…</p>
      ) : connection?.connected ? (
        <div className="whatsapp-connection-summary">
          <strong>{connection.displayPhoneNumber || connection.phoneNumberId}</strong>
          {connection.verifiedName && <span>{connection.verifiedName}</span>}
          <small>This number is connected to this Joy Inbox workspace.</small>
        </div>
      ) : (
        <p className="helper-text">Connect your own WhatsApp Business account. The connection is stored against your authenticated workspace.</p>
      )}

      {connection?.canManage && (
        <>
          {!META_SIGNUP_CONFIGURED ? (
            <p className="whatsapp-setup-required" role="status">
              Meta Embedded Signup is not configured in this frontend build. The platform owner must set the Meta App ID and Embedded Signup Configuration ID.
            </p>
          ) : (
            <>
              <button type="button" className="connection-check-button" onClick={startSignup} disabled={!sdkReady || signupBusy}>
                {sdkReady ? <RefreshCw size={15} /> : <Loader2 className="spin" size={15} />}
                {sdkReady ? (connection.connected ? "Reconnect WhatsApp" : "Connect WhatsApp") : "Loading Meta…"}
              </button>
              {signupCode && (
                <form className="whatsapp-signup-form" onSubmit={(event) => void finishSignup(event)}>
                  <p>Selected number ID: <strong>{phoneNumberId || "Not returned by Meta"}</strong></p>
                  <p>WhatsApp Business Account ID: <strong>{wabaId || "Not returned by Meta"}</strong></p>
                  {!businessId && (
                    <label>
                      Meta Business portfolio ID
                      <input value={businessId} onChange={(event) => setBusinessId(event.target.value)} inputMode="numeric" pattern="[0-9]{5,30}" required />
                    </label>
                  )}
                  <label>
                    WhatsApp two-step verification PIN
                    <input
                      type="password"
                      value={registrationPin}
                      onChange={(event) => setRegistrationPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      autoComplete="one-time-code"
                      required
                    />
                  </label>
                  <button type="submit" disabled={signupBusy || !phoneNumberId || !wabaId}>
                    {signupBusy ? "Connecting…" : "Finish connection"}
                  </button>
                </form>
              )}
            </>
          )}
        </>
      )}
      {!connection?.canManage && !loadingConnection && (
        <p className="helper-text">Only this workspace's owner can start or replace its WhatsApp connection.</p>
      )}
      {notice && <p className="whatsapp-signup-notice" role="status">{notice}</p>}
      {error && <p className="contacts-error" role="alert">{error}</p>}
    </section>
  );
}
