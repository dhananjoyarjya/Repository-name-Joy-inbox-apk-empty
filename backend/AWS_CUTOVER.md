# Joy Inbox AWS cutover checklist

This repository now contains the AWS-backed application paths. The following live-account cutover is still required; committing code does not change the deployed Lambda or Cloudflare environment variables.

## AWS resources

- Region: `ap-south-1` (Mumbai)
- API Lambda: `joy-inbox-api`
- Lambda Function URL: `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/`
- DynamoDB table: `JoyInboxMessages` with string partition key `PK` and string sort key `SK`
- S3 media bucket: `joy-inbox-business-media-2026`

The proposed Lambda execution role needs DynamoDB `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query`, and `Scan` on the table (owner customer search uses `Scan`), plus S3 `PutObject`, `GetObject`, and `DeleteObject` on the media bucket. For team invitations/deactivation, also grant `cognito-idp:AdminCreateUser` and `cognito-idp:AdminDisableUser` on the existing Cognito User Pool. Tenant WhatsApp credentials require scoped Secrets Manager create/read/update permissions. These are proposals only; the live account role has not been inspected. Keep the existing CloudWatch Logs permissions.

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
CORS_ORIGINS=https://joy-inbox.pages.dev,https://joy-inbox-apk-empty.pages.dev
```

Set the provider variables listed in [`docs/ENVIRONMENT_VARIABLES.md`](../docs/ENVIRONMENT_VARIABLES.md) only after the owner confirms the real values. `META_APP_SECRET` is used for Meta code exchange and webhook HMAC; `WHATSAPP_VERIFY_TOKEN` is used by `GET /webhook`. The legacy `PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, and `WHATSAPP_BUSINESS_ACCOUNT_ID` are owner-workspace fallbacks only. Customer WhatsApp tokens are stored in per-tenant Secrets Manager entries. Razorpay credentials and merchant-created monthly plan IDs are owner-provided. Firebase Admin credentials are required only for FCM delivery or the one-time migration; Firebase is not the application sign-in, database, or runtime media store.

## Cognito app client

- Hosted UI domain: `https://ap-south-1lgkttd04s.auth.ap-south-1.amazoncognito.com`
- App client ID: `79jc22fi35794gtpjjis6lh3k`
- Client secret: none
- OAuth flow: Authorization code grant with PKCE
- Scopes: `openid email phone`
- Canonical callback URL: `https://joy-inbox.pages.dev`
- Canonical sign-out URL: `https://joy-inbox.pages.dev`
- Legacy callback/sign-out origins may remain temporarily at `https://joy-inbox-apk-empty.pages.dev` only if already deployed and explicitly allowed.

The owner-only frontend and API both enforce Cognito subject `9113ad9a-50b1-703d-cbda-b97bfafa3eaf`.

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

## Cloudflare Pages environment

Set these build variables on the Cloudflare Pages project:

```text
VITE_API_BASE_URL=https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/
VITE_COGNITO_DOMAIN=https://ap-south-1lgkttd04s.auth.ap-south-1.amazoncognito.com
VITE_COGNITO_APP_CLIENT_ID=79jc22fi35794gtpjjis6lh3k
VITE_COGNITO_REDIRECT_URI=https://joy-inbox.pages.dev
VITE_COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf
```

Keep the existing Firebase web config and VAPID key only while using Firebase Cloud Messaging for browser push notifications. The frontend does not configure or use Firebase Storage.

## Deployment order

1. Run both migrations in dry-run mode, then apply them in the documented order.
2. Update the Lambda environment variables above and deploy the latest Lambda ZIP artifact from the GitHub Actions workflow.
3. Deploy the frontend from `main` to Cloudflare Pages with the build variables above.
4. Test Cognito login, chat list, incoming/outgoing text, media upload/download, contacts, quick replies, deletion, and push notifications.
5. Keep the source partition and prior Lambda package until the live smoke tests pass.

GitHub Actions currently builds and tests the Lambda package; it does not have AWS deployment credentials and therefore does not deploy the function automatically.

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
- Razorpay subscription creation/cancellation, checkout signature verification, provider lookup for captured payments, and signed/idempotent webhook processing.

These are source-level features, not proof of live AWS, Meta, or Razorpay configuration. Local tests use mocks and do not verify a real WABA, captured payment, webhook delivery, or deployed tenant isolation. The owner must supply the actual Meta App/config IDs, supported Graph API version, Razorpay test credentials and plan IDs, and approved account access for safe live verification. Production deployment remains blocked pending explicit owner approval. Queued campaigns and scheduled/delayed workflows are not implemented.