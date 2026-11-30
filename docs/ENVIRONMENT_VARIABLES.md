# Environment Variables

Real credentials and payment/configuration IDs are not stored in this repository. Repository values below are source defaults/candidates only; live AWS and Cloudflare settings were not independently queried in this run.

## Lambda runtime

| Name | Secret? | Used for | Owner action / status |
|---|---:|---|---|
| `AUTH_PROVIDER=cognito` | No | Select Cognito ID-token verification | Confirm existing Lambda value |
| `AWS_REGION` | No | AWS SDK region; source fallback `ap-south-1` | Confirm AWS resource region |
| `JOY_INBOX_TABLE` | No | DynamoDB table; source fallback `JoyInboxMessages` | Confirm table/PK/SK |
| `JOY_INBOX_MEDIA_BUCKET` | No | S3 media bucket; source fallback `joy-inbox-business-media-2026` | Confirm existing bucket and role access |
| `COGNITO_USER_POOL_ID` | No | Cognito token verification | Confirm existing pool |
| `COGNITO_APP_CLIENT_ID` | No | Cognito token verification | Confirm existing app client |
| `COGNITO_OWNER_SUB` | No | Platform-owner authorization; source fallback in `backend/src/owner.js` | Owner must verify live account/sub |
| `CORS_ORIGINS` | No | Exact allowed browser origins | Owner sets deployed Cloudflare origin |
| `FIREBASE_PROJECT_ID` | No | Firebase Admin for FCM | Existing Firebase project |
| `FIREBASE_CLIENT_EMAIL` | Yes/sensitive | Firebase Admin for FCM | Existing service-account identity |
| `FIREBASE_PRIVATE_KEY` | Yes | Firebase Admin for FCM | Existing private key; secure Lambda configuration |
| `META_APP_ID` | No | Server-side authorization-code exchange and Meta signature verification context | Owner supplies actual Meta app ID |
| `META_APP_SECRET` | Yes | Meta code exchange and webhook HMAC | Owner supplies; secure Lambda configuration |
| `META_GRAPH_API_VERSION` | No | Embedded Signup Graph calls; source fallback `v27.0` | Owner confirms supported version |
| `WHATSAPP_VERIFY_TOKEN` | Yes | Meta webhook verification GET | Owner supplies actual token |
| `GRAPH_API_VERSION` | No | Existing WhatsApp Cloud API requests; source fallback `v26.0` | Owner confirms supported version |
| `PHONE_NUMBER_ID` | No | Legacy platform-owner WhatsApp fallback | Owner verifies or removes after owner connection migration |
| `WHATSAPP_ACCESS_TOKEN` | Yes | Legacy platform-owner fallback only; customer tokens never use it | Owner verifies/rotates, secure Lambda configuration |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | No | Legacy owner template API fallback | Owner supplies actual WABA ID if templates are used |
| `RAZORPAY_KEY_ID` | Public identifier | Razorpay Checkout | Owner supplies test-mode key ID |
| `RAZORPAY_KEY_SECRET` | Yes | Checkout signature and Razorpay API Basic Auth | Owner supplies test-mode secret |
| `RAZORPAY_WEBHOOK_SECRET` | Yes | Raw-body Razorpay webhook HMAC | Owner supplies test-mode webhook secret |
| `RAZORPAY_PLAN_ID_{LITE,STARTER,GROWTH,BUSINESS,PRO}_MONTHLY` | No | Subscription creation | Owner creates and supplies five actual plan IDs; no IDs are inferred |
| `FIREBASE_STORAGE_BUCKET` | No | One-time Firestore/Firebase Storage-to-DynamoDB/S3 migration script only | Set only when running migration; not a Lambda media setting |

`META_WEBHOOK_VERIFY_TOKEN` and `META_WEBHOOK_APP_SECRET` are not read by the current source; use `WHATSAPP_VERIFY_TOKEN` and `META_APP_SECRET`. `META_EMBEDDED_SIGNUP_CONFIG_ID` is a frontend public build variable, not a Lambda variable.

The current application stores each tenant's WhatsApp token at `joy-inbox/whatsapp/<cognito-sub>` in Secrets Manager with JSON fields `accessToken`, `tokenType`, and `storedAt`. Static Meta, Razorpay, Firebase, and legacy-owner credentials are read from Lambda environment variables by current code. Putting those static values in Secrets Manager alone will not make the application load them; a code change to resolve them at runtime requires separate approval.

## Cloudflare Pages build

| Name | Secret? | Used for | Owner action / status |
|---|---:|---|---|
| `VITE_API_BASE_URL` | No | Existing Lambda Function URL | Preserve the existing URL; confirm value |
| `VITE_COGNITO_DOMAIN` | No | Cognito Hosted UI | Confirm live domain |
| `VITE_COGNITO_APP_CLIENT_ID` | No | Cognito Hosted UI | Confirm live client |
| `VITE_COGNITO_REDIRECT_URI` | No | Hosted UI callback and sign-out URI | Must match Cognito app client settings |
| `VITE_COGNITO_OWNER_SUB` | No | Show the Admin Customers controls only for owner subject | Must match the verified `COGNITO_OWNER_SUB` |
| `VITE_META_APP_ID` | No | Meta Embedded Signup SDK | Owner supplies actual Meta app ID |
| `VITE_META_EMBEDDED_SIGNUP_CONFIG_ID` | No | Meta Embedded Signup SDK | Owner supplies actual Meta configuration ID |
| `VITE_META_GRAPH_API_VERSION` | No | Meta SDK initialization; source fallback `v27.0` | Confirm supported version |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` | Public Firebase web configuration | FCM only | Use existing Firebase web app values |
| `VITE_FIREBASE_VAPID_KEY` | Public key | FCM Web Push | Owner supplies existing Web Push public key |

`VITE_FIREBASE_STORAGE_BUCKET` is not required by the frontend and is not used for application media. Do not expose server secrets or access tokens through `VITE_*` variables.

## Lambda deployment owner actions

1. Verify the existing Lambda/function URL, table, S3 bucket, Cognito pool/client, execution role, region, account ID, and owner subject in AWS.
2. Set the required Lambda variables without changing the existing Function URL.
3. Configure the least-privilege policy in [`AWS_CONFIGURATION.md`](./AWS_CONFIGURATION.md), retaining existing CloudWatch logging.
4. Create/rotate actual secrets and Meta/Razorpay configuration values; do not use example placeholders.
5. Configure the matching Cloudflare Pages public variables and Cognito allowed callback/sign-out URLs.
6. Approve deployment and live smoke tests separately; this checklist alone does not deploy anything.
