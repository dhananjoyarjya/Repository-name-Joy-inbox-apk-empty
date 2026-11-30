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
| `CORS_ORIGINS` | Exact allowed browser origins, comma-separated | Confirm live Pages origin |
| `META_APP_ID` | Meta OAuth code exchange | Owner's public Meta App ID |
| `META_APP_SECRET` | OAuth exchange and Meta webhook HMAC | Secret; owner supplies |
| `META_GRAPH_API_VERSION` | Embedded Signup Graph calls | Confirm supported version with owner |
| `WHATSAPP_VERIFY_TOKEN` | Meta `GET /webhook` subscription verification | Secret; owner supplies |
| `PHONE_NUMBER_ID` | Legacy owner-workspace fallback only | Owner's existing phone-number ID |
| `WHATSAPP_ACCESS_TOKEN` | Legacy owner-workspace fallback only | Secret; owner supplies |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Legacy owner template fallback only | Owner's WABA ID |
| `GRAPH_API_VERSION` | General WhatsApp Cloud API calls | Confirm supported version with owner |
| `RAZORPAY_KEY_ID` | Checkout provider key | Owner's test key first; public identifier |
| `RAZORPAY_KEY_SECRET` | Checkout signature and API authentication | Secret; owner supplies |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhook HMAC | Secret; owner supplies |
| `RAZORPAY_PLAN_ID_LITE_MONTHLY` | Lite subscription creation | Merchant-created ID; owner supplies |
| `RAZORPAY_PLAN_ID_STARTER_MONTHLY` | Starter subscription creation | Merchant-created ID; owner supplies |
| `RAZORPAY_PLAN_ID_GROWTH_MONTHLY` | Growth subscription creation | Merchant-created ID; owner supplies |
| `RAZORPAY_PLAN_ID_BUSINESS_MONTHLY` | Business subscription creation | Merchant-created ID; owner supplies |
| `RAZORPAY_PLAN_ID_PRO_MONTHLY` | Pro subscription creation | Merchant-created ID; owner supplies |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin FCM/migration | Project ID `project-5855e90b-5388-411f-a7c`; get email/private key from a service account in that Firebase project; never commit credentials |
| `FIREBASE_SERVICE_ACCOUNT` | Alternative to the three Firebase fields | Optional complete JSON, secret |

`VERIFY_TOKEN` and `WHATSAPP_APP_SECRET` are code-level legacy aliases for `WHATSAPP_VERIFY_TOKEN` and `META_APP_SECRET`; prefer the named variables above. `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_WEBHOOK_VERIFY_TOKEN`, and `META_WEBHOOK_APP_SECRET` are not read by the backend.

Customer Meta tokens are created by the application in Secrets Manager at `joy-inbox/whatsapp/<tenant-sub>`. Lambda's platform-level integration secrets above are currently read from environment variables, not resolved from secret ARNs. If the owner stores them in Secrets Manager, their deployment process must securely inject the values into Lambda's environment.

## Frontend build variables (GitHub Actions / Cloudflare Pages)

| Variable | Classification | Value/source |
|---|---|---|
| `VITE_API_BASE_URL` | Public | Existing Lambda Function URL with trailing slash; do not change it |
| `VITE_COGNITO_DOMAIN` | Public | Candidate Hosted UI domain from AWS config |
| `VITE_COGNITO_APP_CLIENT_ID` | Public | Candidate Cognito app client |
| `VITE_COGNITO_REDIRECT_URI` | Public | Actual Pages origin |
| `VITE_COGNITO_OWNER_SUB` | Public identity used for owner-only UI gating | Confirmed owner `sub` |
| `VITE_META_APP_ID` | Public | Owner's Meta App ID |
| `VITE_META_EMBEDDED_SIGNUP_CONFIG_ID` | Public | Owner-created Embedded Signup configuration ID |
| `VITE_META_GRAPH_API_VERSION` | Public | Must match a supported owner-approved version |
| `VITE_FIREBASE_API_KEY` | Public web configuration | `AIzaSyDIAdHyStnITIdESAlSM_-tl18GuzpbIf0`; FCM only |
| `VITE_FIREBASE_PROJECT_ID` | Public web configuration | `project-5855e90b-5388-411f-a7c`; FCM only |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Public web configuration | `62360576370`; FCM only |
| `VITE_FIREBASE_APP_ID` | Public web configuration | `1:62360576370:web:beaebfe595691e39a27deb`; FCM only |
| `VITE_FIREBASE_VAPID_KEY` | Public web-push key | FCM only |

The Meta App ID/configuration ID are placeholders in `frontend/.env.example`; Embedded Signup remains unavailable until the owner supplies and verifies both. Never expose Meta App Secret, WhatsApp access tokens, Razorpay secrets, Firebase service-account credentials, or Cognito refresh tokens in frontend variables.

The source reads `AWS_REGION`, `JOY_INBOX_TABLE`, and `JOY_INBOX_MEDIA_BUCKET` in the backend; it does not read `APP_AWS_REGION`, `DYNAMODB_TABLE`, or `S3_MEDIA_BUCKET`. The frontend consumes `VITE_COGNITO_APP_CLIENT_ID` and `VITE_COGNITO_OWNER_SUB`, while the backend consumes `COGNITO_USER_POOL_ID`, `COGNITO_APP_CLIENT_ID`, and `COGNITO_OWNER_SUB`. No code currently reads a `COGNITO_CUSTOMER_GROUP` setting; tenant authorization uses Cognito subjects and workspace records. The GitHub Pages workflows read the public frontend settings above from repository Actions variables (not Firebase Admin credentials).
