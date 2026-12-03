# Environment Variables

Repository candidates below are not evidence that the live Lambda or Cloudflare project is configured. Do not copy placeholders as credentials or invent Meta configuration IDs, Razorpay plan IDs, or provider secrets.

## Lambda

| Variable | Required use | Value/source |
|---|---|---|
| `AUTH_PROVIDER` | Auth provider selection | `cognito` |
| `AWS_REGION` | AWS SDK region | Candidate `ap-south-1` |
| `JOY_INBOX_TABLE` | DynamoDB table | Candidate `JoyInboxMessages` |
| `JOY_INBOX_MEDIA_BUCKET` | Customer media bucket | Existing target candidate `joy-inbox-business-media-2026` |
| `COGNITO_USER_POOL_ID` | Cognito ID-token verification and team management | Candidate `ap-south-1_LGKtTD04s` |
| `COGNITO_APP_CLIENT_ID` | Cognito ID-token verification | Candidate `79jc22fi35794gtpjjis6lh3k` |
| `COGNITO_OWNER_SUB` | Verified platform-owner identity | Candidate `9113ad9a-50b1-703d-cbda-b97bfafa3eaf` |
| `CORS_ORIGINS` | Exact allowed browser origins, comma-separated | `https://repository-name-joy-inbox-apk-empty.pages.dev` |
| `META_APP_ID` | Meta OAuth code exchange | Owner's public Meta App ID |
| `META_APP_SECRET` | OAuth exchange and Meta webhook HMAC | Secret; owner supplies |
| `META_GRAPH_API_VERSION` | Embedded Signup Graph calls | Confirm supported version with owner |
| `WHATSAPP_VERIFY_TOKEN` | Meta `GET /webhook` subscription verification | Secret; owner supplies |
| `PHONE_NUMBER_ID` | Legacy owner-workspace fallback only | Owner's existing phone-number ID |
| `WHATSAPP_ACCESS_TOKEN` | Legacy owner-workspace fallback only | Secret; owner supplies |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Legacy owner template fallback only | Owner's WABA ID |
| `GRAPH_API_VERSION` | General WhatsApp Cloud API calls | Confirm supported version with owner |
| `RAZORPAY_MODE` | Runtime mode guard | `test` |
| `RAZORPAY_SECRET_ID` | Secrets Manager lookup | `joy-inbox/razorpay/test` |
| `RAZORPAY_LIVE_ENABLED` | Second live-mode guard | `false`; do not change without explicit live-payment approval |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin FCM/migration | Project ID `project-5855e90b-5388-411f-a7c`; get email/private key from a service account in that Firebase project; never commit credentials |
| `FIREBASE_SERVICE_ACCOUNT` | Alternative to the three Firebase fields | Optional complete JSON, secret |

`VERIFY_TOKEN` and `WHATSAPP_APP_SECRET` are code-level legacy aliases for `WHATSAPP_VERIFY_TOKEN` and `META_APP_SECRET`; prefer the named variables above. `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_WEBHOOK_VERIFY_TOKEN`, and `META_WEBHOOK_APP_SECRET` are not read by the backend.

Customer Meta tokens are created by the application in Secrets Manager at `joy-inbox/whatsapp/<tenant-sub>`. Razorpay test credentials, webhook secret, and actual test plan IDs are read directly from Secrets Manager at runtime. Other platform-level Meta and Firebase Admin secrets remain backend-only Lambda configuration; never put them in the frontend.

### Razorpay Test Mode secret

1. In **Razorpay Dashboard**, enable **Test Mode**. Under **Account & Settings → API Keys**, generate the Test Key ID and Key Secret. Keep the Secret private.
2. Under **Subscriptions → Plans**, create five monthly plans using the exact agreed INR prices: Lite ₹299, Starter ₹599, Growth ₹999, Business ₹1,499, Pro ₹1,999. Copy each actual Test Mode Plan ID; do not invent or reuse Live Mode IDs.
3. Under **Account & Settings → Webhooks**, configure the API Gateway URL `https://<API_ID>.execute-api.ap-south-1.amazonaws.com/razorpay/webhook`, generate a webhook secret, and subscribe to the events the handler processes: `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `subscription.paused`, `subscription.resumed`, and `payment.failed`. Keep this secret private.
4. In **AWS Console → Secrets Manager → Store a new secret → Other type of secret**, store one JSON key/value secret named `joy-inbox/razorpay/test` in `ap-south-1`:

```json
{
  "mode": "test",
  "keyId": "rzp_test_<merchant-test-key-id>",
  "keySecret": "<merchant-test-key-secret>",
  "webhookSecret": "<merchant-test-webhook-secret>",
  "planIds": {
    "lite": "<test-plan-id-lite>",
    "starter": "<test-plan-id-starter>",
    "growth": "<test-plan-id-growth>",
    "business": "<test-plan-id-business>",
    "pro": "<test-plan-id-pro>"
  }
}
```

Replace every angle-bracketed value using the Razorpay Test Mode dashboard. Do not send the values in GitHub or chat. Configure the Lambda environment with only `RAZORPAY_MODE=test`, `RAZORPAY_SECRET_ID=joy-inbox/razorpay/test`, and `RAZORPAY_LIVE_ENABLED=false`. Add `secretsmanager:GetSecretValue` for `arn:aws:secretsmanager:ap-south-1:<ACCOUNT_ID>:secret:joy-inbox/razorpay/test-*` to the existing Lambda execution role after verifying the account ID. The code rejects a live key in test mode and refuses live mode unless both the environment and secret mode are explicitly approved.

The source supports subscription creation, recurring billing through Razorpay Subscriptions, cancellation, provider-side captured-payment verification, and signed/idempotent webhook processing. It does **not** yet implement customer-initiated refunds or a ₹1 authorization/refund flow. Razorpay's [subscription setup](https://razorpay.com/docs/payments/subscriptions/create/) documents an authentication transaction, and its [normal refund API](https://razorpay.com/docs/api/refunds/create-normal/) supports refunds of captured payments. Those documents do not establish this merchant's ₹1 authorization/capture/refund behavior across payment methods; that needs merchant-account testing and explicit business consent text. No ₹1 charge/refund is claimed or invoked in this code.

## Frontend build variables (GitHub Actions / Cloudflare Pages)

| Variable | Classification | Value/source |
|---|---|---|
| `VITE_API_BASE_URL` | Public | API Gateway HTTP API invoke URL, e.g. `https://<API_ID>.execute-api.ap-south-1.amazonaws.com/`; not the Lambda Function URL |
| `VITE_COGNITO_DOMAIN` | Public | Candidate Hosted UI domain from AWS config |
| `VITE_COGNITO_APP_CLIENT_ID` | Public | Candidate Cognito app client |
| `VITE_COGNITO_REDIRECT_URI` | Public | `https://repository-name-joy-inbox-apk-empty.pages.dev` |
| `VITE_COGNITO_OWNER_SUB` | Public identity used for owner-only UI gating | Confirmed owner `sub` |
| `VITE_META_APP_ID` | Public | Owner's Meta App ID |
| `VITE_META_EMBEDDED_SIGNUP_CONFIG_ID` | Public | Owner-created Embedded Signup configuration ID |
| `VITE_META_GRAPH_API_VERSION` | Public | Must match a supported owner-approved version |
| `VITE_FIREBASE_API_KEY` | Optional public web configuration; browser push notifications only | `AIzaSyDIAdHyStnITIdESAlSM_-tl18GuzpbIf0`; FCM |
| `VITE_FIREBASE_PROJECT_ID` | Optional public web configuration; browser push notifications only | `project-5855e90b-5388-411f-a7c`; FCM |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Optional public web configuration; browser push notifications only | `62360576370`; FCM |
| `VITE_FIREBASE_APP_ID` | Optional public web configuration; browser push notifications only | `1:62360576370:web:beaebfe595691e39a27deb`; FCM |
| `VITE_FIREBASE_VAPID_KEY` | Optional public web-push key | FCM only |

Firebase web variables are optional and used only for browser push notifications. If push notifications are enabled, configure the Firebase web settings and VAPID key; without them, login and the dashboard continue to work, but browser push is unavailable. Authentication and all application data, APIs, files, and media remain on AWS. Never expose Meta App Secret, WhatsApp access tokens, Razorpay secrets, Firebase service-account credentials, or Cognito refresh tokens in frontend variables.

The Meta App ID/configuration ID are placeholders in `frontend/.env.example`; Embedded Signup remains unavailable until the owner supplies and verifies both.

The source reads `AWS_REGION`, `JOY_INBOX_TABLE`, and `JOY_INBOX_MEDIA_BUCKET` in the backend; it does not read `APP_AWS_REGION`, `DYNAMODB_TABLE`, or `S3_MEDIA_BUCKET`. The frontend consumes `VITE_COGNITO_APP_CLIENT_ID` and `VITE_COGNITO_OWNER_SUB`, while the backend consumes `COGNITO_USER_POOL_ID`, `COGNITO_APP_CLIENT_ID`, and `COGNITO_OWNER_SUB`. No code currently reads a `COGNITO_CUSTOMER_GROUP` setting; tenant authorization uses Cognito subjects and workspace records.

## Cloudflare Pages build

Configure the existing Pages project from Git:

| Setting | Value |
|---|---|
| GitHub repository | `dhananjoyarjya/Repository-name-Joy-inbox-apk-empty` |
| Production branch | `main` |
| Root directory | `frontend` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Node.js version | `22` (`NODE_VERSION=22`) |

Set the frontend `VITE_*` values above as **Production** build environment variables. `VITE_API_BASE_URL` is required for the app to render. Firebase web configuration and `VITE_FIREBASE_VAPID_KEY` are optional and are only needed for browser push notifications. Set the Cognito redirect URI to the Pages origin exactly, without a trailing slash, and register that identical URI as both the Cognito callback and sign-out URL. Set the same origin in Lambda `CORS_ORIGINS` and API Gateway CORS. Meta App/configuration IDs must be the real owner-provided values; the `.env.example` placeholders do not enable Embedded Signup.

The repository's GitHub Pages Actions workflows are separate from Cloudflare Pages and are not the Cloudflare deployment mechanism. The Cloudflare deploy workflow in `.github/workflows/deploy-cloudflare-pages.yml` supports manual dispatch; automatic deploys on pushes to `main` are disabled unless the repository Actions variable `CLOUDFLARE_AUTO_DEPLOY_ENABLED` is exactly `true`. Before enabling it, create a protected GitHub `production` environment and configure required reviewers in **GitHub → Settings → Environments → production**. Add environment variables `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_PAGES_PROJECT_NAME`, and every `VITE_*` setting above. In **Cloudflare Dashboard → My Profile → API Tokens → Create Token**, use the Cloudflare Pages deployment template (or a custom token with only **Account → Cloudflare Pages → Edit** for the selected account). Store it as GitHub environment secret `CLOUDFLARE_API_TOKEN`. Deploying from this workflow does not require Cloudflare's separate Git integration; avoid enabling a second automatic deploy path. The Pages URL can serve HTTP 200 even when the Git integration, project build settings, or production variables are not verified.
