# Joy Inbox AWS cutover checklist

This repository now contains the AWS-backed application paths. The following live-account cutover is still required; committing code does not change the deployed Lambda or Cloudflare environment variables.

## AWS resources

- Region: `ap-south-1` (Mumbai)
- API Lambda: `joy-inbox-api`
- Lambda Function URL: `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/`
- DynamoDB table: `JoyInboxMessages` with string partition key `PK` and string sort key `SK`
- S3 media bucket: `joy-inbox-business-media-2026`

The Lambda execution role needs DynamoDB `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, and `Query` on the table, plus S3 `PutObject`, `GetObject`, and `DeleteObject` on the media bucket. For team invitations/deactivation, also grant `cognito-idp:AdminCreateUser` and `cognito-idp:AdminDisableUser` on the existing Cognito User Pool. Keep the existing CloudWatch Logs permissions.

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
CORS_ORIGINS=https://joy-inbox-apk-empty.pages.dev
```

Keep the existing WhatsApp Cloud API and Meta webhook environment variables. Set WHATSAPP_BUSINESS_ACCOUNT_ID to the WABA ID that owns the approved message templates; template listing and sending also require the existing PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN. Firebase Admin credentials are still required for FCM delivery only; Firebase is no longer the application sign-in or database path.

## Cognito app client

- Hosted UI domain: `https://ap-south-1lgkttd04s.auth.ap-south-1.amazoncognito.com`
- App client ID: `79jc22fi35794gtpjjis6lh3k`
- Client secret: none
- OAuth flow: Authorization code grant with PKCE
- Scopes: `openid email phone`
- Callback URL: `https://joy-inbox-apk-empty.pages.dev`
- Sign-out URL: `https://joy-inbox-apk-empty.pages.dev`

The owner-only frontend and API both enforce Cognito subject `9113ad9a-50b1-703d-cbda-b97bfafa3eaf`.

## One-time DynamoDB owner-partition migration

Earlier records were written under the legacy Firebase UID partition `OWNER#Vy49nGnw74gR5SFHmjN0DOQ2QFE3`. The new Cognito owner partition is `OWNER#9113ad9a-50b1-703d-cbda-b97bfafa3eaf`.

Two migration scripts are provided. Run them in this order: first copy any already-migrated AWS records from the old DynamoDB partition, then import the remaining Firestore records and Firebase Storage media. Both scripts are idempotent and retain their source data.

```bash
cd backend

# 1) Existing DynamoDB owner partition: dry run, then apply
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf npm run migrate-owner-data
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf npm run migrate-owner-data -- --apply

# 2) Legacy Firestore chats/messages, contacts, quick replies, greeting settings,
#    deleted-chat markers, FCM device tokens, and Firebase Storage media
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf FIREBASE_STORAGE_BUCKET=joy-inbox.firebasestorage.app npm run migrate-firestore-data
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf FIREBASE_STORAGE_BUCKET=YOUR_EXISTING_FIREBASE_BUCKET npm run migrate-firestore-data -- --apply
```

The Firestore migration requires the existing Firebase Admin service-account environment variables and read access to the old Firestore and Storage bucket, plus DynamoDB write access and S3 write access. Its dry run reads Firestore and checks media existence but does not write to DynamoDB or S3. Review the counts before applying. Do not delete the legacy Firestore documents, Firebase Storage objects, or DynamoDB source partition until the migrated app has been checked.

## Cloudflare Pages environment

Set these build variables on the Cloudflare Pages project:

```text
VITE_API_BASE_URL=https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/
VITE_COGNITO_DOMAIN=https://ap-south-1lgkttd04s.auth.ap-south-1.amazoncognito.com
VITE_COGNITO_APP_CLIENT_ID=79jc22fi35794gtpjjis6lh3k
VITE_COGNITO_REDIRECT_URI=https://joy-inbox-apk-empty.pages.dev
VITE_COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf
```

Keep the existing Firebase web config and VAPID key only while using Firebase Cloud Messaging for browser push notifications.

## Deployment order

1. Run both migrations in dry-run mode, then apply them in the documented order.
2. Update the Lambda environment variables above and deploy the latest Lambda ZIP artifact from the GitHub Actions workflow.
3. Deploy the frontend from `main` to Cloudflare Pages with the build variables above.
4. Test Cognito login, chat list, incoming/outgoing text, media upload/download, contacts, quick replies, deletion, and push notifications.
5. Keep the source partition and prior Lambda package until the live smoke tests pass.

GitHub Actions currently builds and tests the Lambda package; it does not have AWS deployment credentials and therefore does not deploy the function automatically.

## Workspace features added in the release branch

The staged release branch adds:
- Conversation status (open, pending, resolved) and up to 10 customer tags, stored with the chat record in DynamoDB.
- Private internal notes stored as owner-scoped DynamoDB records; they are not sent to WhatsApp.
- An approved-template list and template-send endpoint. Sending checks the live WABA template list and rejects templates that are not APPROVED.
- Incoming-message automation rules for keyword matching and three safe actions: set conversation status, add a customer tag, or send a text reply inside WhatsApp's 24-hour customer-service window. Send actions use idempotency keys to reduce duplicate replies.
- Cognito team invitations with admin/agent roles, shared owner-scoped inbox data, and server-side role checks. The owner invites users; disabled member records are rejected by API authentication.
- An inbox overview for conversation counts, unread counts, pinned/archived conversations, statuses, and recent activity. It is a conversation-level overview, not message-delivery or revenue analytics.

The template UI accepts a JSON array of WhatsApp template components for dynamic parameters. Template sends require WHATSAPP_BUSINESS_ACCOUNT_ID; this value is intentionally a placeholder in .env.example and must be taken from the user's Meta Business account, not guessed.

These additions are code only until the pull request is reviewed/merged, the Lambda package is deployed, the required environment variable is set, and live smoke tests pass. Queued campaigns with explicit opt-in enforcement, scheduled/delayed workflows, full-funnel analytics, and paid subscriptions/payment processing are not enabled by this change and require their own secure integration and provider configuration.