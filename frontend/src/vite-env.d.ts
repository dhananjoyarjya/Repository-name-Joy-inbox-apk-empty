/// <reference types="vite/client" />

declare global {
  interface Window {
    FB?: {
      init: (options: { appId: string; xfbml: boolean; version: string }) => void;
      login: (
        callback: (response: { authResponse?: { code?: string }; status?: string }) => void,
        options: {
          config_id: string;
          response_type: "code";
          override_default_response_type: true;
          extras: {
            setup: Record<string, never>;
            feature: "whatsapp_embedded_signup";
            sessionInfoVersion: number;
          };
        }
      ) => void;
    };
    fbAsyncInit?: () => void;
    Razorpay?: new (options: {
      key: string;
      subscription_id: string;
      name: string;
      description: string;
      handler: (response: {
        razorpay_payment_id: string;
        razorpay_subscription_id: string;
        razorpay_signature: string;
      }) => void;
      modal?: { ondismiss?: () => void };
    }) => { open: () => void };
  }
}

export {};
