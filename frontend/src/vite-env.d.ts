/// <reference types="vite/client" />

declare global {
  interface MetaFacebookSdk {
    init: (options: {
      appId: string;
      cookie: boolean;
      xfbml: boolean;
      version: string;
    }) => void;
    login: (
      callback: (response: { authResponse?: { code?: string } | null }) => void,
      options: Record<string, unknown>
    ) => void;
  }

  interface Window {
    FB?: MetaFacebookSdk;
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
