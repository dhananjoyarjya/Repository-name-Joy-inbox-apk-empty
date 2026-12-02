# Joy Inbox AWS cutover checklist

This repository contains source-level AWS integrations and a non-destructive API Gateway HTTP API template. The live-account cutover is still required; committing code does not change the deployed Lambda, Cognito, or Cloudflare settings.

## AWS resources

- Region: `ap-south-1` (Mumbai)
- API Lambda: `joy-inbox-api`
- Lambda Function URL (owner-confirmed `AWS_IAM`; do not change to `NONE`): `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/`
- DynamoDB table: `JoyInboxMessages` with string partition key `PK` and string sort key `SK`
- S3 media bucket: `joy-inbox-business-media-2026`

The proposed Lambda execution role needs DynamoDB `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query`, and `Scan` on the table (owner customer search uses `Scan`), plus S3 `PutObject`, `GetObject`, `DeleteObject`, `GetObjectTagging`, and `PutObjectTagging` on the media bucket. For team invitations/deactivation, also grant `cognito-idp:AdminCreateUser` and `cognito-idp:AdminDisableUser` on the existing Cognito User Pool. Tenant WhatsApp credentials require scoped Secrets Manager create/read/update permissions. Razorpay test config requires `secretsmanager:GetSecretValue` scoped to `joy-inbox/razorpay/test-*`. These are proposals only; the live account role has not been inspected. Keep the existing CloudWatch Logs permissions.

## Lambda environment

Set these on `joy-inbox-api` before switching traffic:

```text
AUTH_PROVIDER=cognito
AWS_REGION=ap-south-1
JOY_INBOX_TABLE=JoyInboxMessages
JOY_INBOX_MEDIA_BUCKET=joy-inbox-business-media-2026
COGNITO_USER_POOL_ID=ap-south-1_LGKtTD04s
COGNITO_APP_CLIENT_ID=79jc22fi35794gtpjjis6lh3k
COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf
CORS_ORIGINS=https://repository-name-joy-inbox-apk-empty.pages.dev
RAZORPAY_MODE=test
RAZORPAY_SECRET_ID=joy-inbox/razorpay/test
RAZORPAY_LIVE_ENABLED=false
```

Set the provider variables listed in [`docs/ENVIRONMENT_VARIABLES.md`](../docs/ENVIRONMENT_VARIABLES.md) only after the owner confirms the real values. `META_APP_SECRET` is used for Meta code exchange and webhook HMAC; `WHATSAPP_VERIFY_TOKEN` is used by `GET /webhook`. The legacy `PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, and `WHATSAPP_BUSINESS_ACCOUNT_ID` are owner-workspace fallbacks only. Customer WhatsApp tokens are stored in per-tenant Secrets Manager entries. Razorpay test credentials, webhook secret, and merchant-created test plan IDs belong in `joy-inbox/razorpay/test`, not Lambda environment variables. Firebase Admin credentials are required only for FCM delivery or the one-time migration; Firebase is not the application sign-in, database, or runtime media store.

## Cognito app client

- Hosted UI domain: `https://ap-south-1lgkttd04s.auth.ap-south-1.amazoncognito.com`
- App client ID: `79jc22fi35794gtpjjis6lh3k`
- Client secret: none
- OAuth flow: Authorization code grant with PKCE
- Scopes: `openid email phone`
- Callback URL: `https://repository-name-joy-inbox-apk-empty.pages.dev`
- Sign-out URL: `https://repository-name-joy-inbox-apk-empty.pages.dev`

The owner-only frontend and API both enforce Cognito subject `9113ad9a-50b1-703d-cbda-b97bfafa3eaf`.

If Hosted UI shows “Login pages unavailable” or redirects with `invalid_request`, verify the existing user-pool domain/branding, app-client authorization-code grant with PKCE, `openid email phone` scopes, and exact callback/sign-out URLs under **Cognito → User pools → App integration**. The error by itself does not identify a root cause; no live Cognito setting was changed.

## One-time DynamoDB owner-partition migration

Earlier records were written under the legacy Firebase UID partition `OWNER#Vy49nGnw74gR5SFHmjN0DOQ2QFE3`. The new Cognito owner partition is `OWNER#9113ad9a-50b1-703d-cbda-b97bfafa3eaf`.

Two migration scripts are provided. Run them in this order: first copy any already-migrated AWS records from the old DynamoDB partition, then import the remaining Firestore records and legacy Firebase Storage media. The second script copies media into tenant-scoped keys in the existing S3 bucket `joy-inbox-business-media-2026`; it also re-keys legacy S3 objects without deleting their source objects. Both scripts retain the original Firestore records and Firebase Storage objects.

```bash
cd backend

# 1) Existing DynamoDB owner partition: dry run, then apply
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf npm run migrate-owner-data
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf npm run migrate-owner-data -- --apply

# 2) Legacy Firestore chats/messages, contacts, quick replies, greeting settings,
#    deleted-chat markers, FCM device tokens, and Firebase Storage media
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf LEGACY_FIREBASE_STORAGE_BUCKET=YOUR_EXISTING_FIREBASE_BUCKET npm run migrate-firestore-data
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf LEGACY_FIREBASE_STORAGE_BUCKET=YOUR_EXISTING_FIREBASE_BUCKET npm run migrate-firestore-data -- --apply
```

The Firestore migration requires the existing Firebase Admin service-account environment variables and read access to the old Firestore and Storage bucket, plus DynamoDB read/write access and S3 `HeadObject`, `GetObject`, `PutObject`, and `CopyObject` access. `LEGACY_FIREBASE_STORAGE_BUCKET` is a one-time migration setting and is not a Lambda runtime variable. Its dry run reads Firestore and checks Firebase Storage media but does not write to DynamoDB or S3. Review the counts before applying. Do not delete the legacy Firestore documents, Firebase Storage objects, S3 source objects, or DynamoDB source partition until the migrated app has been checked and the owner explicitly approves cleanup.

## API Gateway and Cloudflare Pages

The recommended endpoint is the Cognito-authorized HTTP API created from `infra/api-gateway-http-api.yaml`. It integrates with the existing Lambda, protects `$default` with a JWT authorizer, and leaves only Meta and Razorpay webhook paths public at the gateway. Confirm the Cloudflare Pages origin and live AWS IDs before applying; the template has not been deployed.

Set these build variables on the Cloudflare Pages production environment after an owner-approved API Gateway cutover:

```text
VITE_API_BASE_URL=https://YOUR_API_ID.execute-api.ap-south-1.amazonaws.com/
VITE_COGNITO_DOMAIN=https://ap-south-1lgkttd04s.auth.ap-south-1.amazoncognito.com
VITE_COGNITO_APP_CLIENT_ID=79jc22fi35794gtpjjis6lh3k
VITE_COGNITO_REDIRECT_URI=https://repository-name-joy-inbox-apk-empty.pages.dev
VITE_COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf
```

Keep the existing Firebase web config and VAPID key only while using Firebase Cloud Messaging for browser push notifications. The frontend does not configure or use Firebase Storage.

The Cloudflare workflow supports manual dispatch. Push-triggered deploys stay disabled unless repository Actions variable `CLOUDFLARE_AUTO_DEPLOY_ENABLED=true`. Before enabling it, configure a GitHub `production` environment with required reviewers, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_PAGES_PROJECT_NAME`, the `VITE_*` environment variables, and a least-privilege `CLOUDFLARE_API_TOKEN`. A Pages URL serving HTTP 200 does not verify its production variables or backend.

## Retention policy

The code writes `expiresAtEpoch` for message/chat/note/deletion records and `retention-days` tags to new media. Existing objects/records need an owner-reviewed backfill. Run `node scripts/backfill-retention.js` from `backend/` for a dry run; `--apply` writes tags and TTL attributes but does not itself delete data. Enable DynamoDB TTL on `expiresAtEpoch` and S3 lifecycle rules for tag values 90/180/365 only after approval and legal review. Do not configure a bucket-wide unfiltered expiration; see `docs/AWS_CONFIGURATION.md`.

## Deployment order

1. Confirm AWS account, IDs, origin, role and resources. Resolve Cognito login using the checklist above.
2. Create and review the non-destructive API Gateway change set; apply only with owner approval. Do not change the Function URL to `NONE`.
3. Configure the Lambda environment, least-privilege role and Razorpay Test Mode secret after verifying exact owner-provided values.
4. Package a new Lambda ZIP without overwriting existing ZIPs and deploy it only with explicit approval.
5. Configure the GitHub production environment and Cloudflare variables/reviewers, then run only approved staging/test deployment.
6. Test Cognito login, protected routes, CORS, tenant isolation, signed webhooks, chat, media, subscription checkout and cancellation in approved test environments.
7. Retain the prior packages and source data until owner-reviewed smoke tests pass. No resource changes or deployment are performed by this local runbook.

The existing GitHub Actions workflows do not deploy the Lambda automatically.

## Application features represented in this worktree

The current source includes:
- Conversation status (open, pending, resolved) and up to 10 customer tags, stored with the chat record in DynamoDB.
- Private internal notes stored as owner-scoped DynamoDB records; they are not sent to WhatsApp.
- An approved-template list and template-send endpoint. Sending checks the live WABA template list and rejects templates that are not APPROVED.
- Incoming-message automation rules for keyword matching and three safe actions: set conversation status, add a customer tag, or send a text reply inside WhatsApp's 24-hour customer-service window. Send actions use idempotency keys to reduce duplicate replies.
- Cognito team invitations with admin/agent roles, shared owner-scoped inbox data, and server-side role checks. The owner invites users; disabled member records are rejected by API authentication.
- An inbox overview for conversation counts, unread counts, pinned/archived conversations, statuses, and recent activity. It is a conversation-level overview, not message-delivery or revenue analytics.
- Platform-owner customer search plus lifetime or time-limited Free Pro grants and revocation, guarded in both frontend and backend.
- Customer-facing Meta Embedded Signup, tenant-specific WhatsApp token storage/routing, and tenant WhatsApp connection status.
- Razorpay subscription creation/cancellation, checkout signature verification, provider lookup for captured payments, and signed/idempotent webhook processing. Test credentials and plan IDs are loaded from Secrets Manager. Customer-initiated refunds and ₹1 authorization/refund are not implemented or live-tested.

These are source-level features, not proof of live AWS, Meta, or Razorpay configuration. Local tests use mocks and do not verify a real WABA, captured payment, webhook delivery, or deployed tenant isolation. The owner must supply the actual Meta App/config IDs, supported Graph API version, Razorpay Test Mode credentials/webhook/plan IDs, and approved account access for safe live verification. Production deployment remains blocked pending explicit owner approval. Queued campaigns and scheduled/delayed workflows are not implemented.