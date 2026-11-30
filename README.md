# JOY INBOX

JOY INBOX is a private WhatsApp Cloud API customer-support inbox.

## Project stack

### Frontend
- React
- TypeScript
- Vite
- Tailwind CSS
- Amazon Cognito Hosted UI
- Firebase Cloud Messaging (push notifications only)
- Lucide Icons

### Backend
- Node.js 22
- AWS Lambda
- Amazon DynamoDB
- Amazon S3 (`joy-inbox-business-media-2026`)
- AWS Secrets Manager
- WhatsApp Cloud API
- Firebase Admin SDK for FCM delivery and legacy-data migration only

## Features

- Owner authentication
- Real-time chat list
- Real-time text message history
- Incoming WhatsApp text messages
- Outgoing WhatsApp text messages
- Saved Quick Replies
- Quick Reply search
- Slash shortcut in the message composer
- Cognito-authenticated, tenant-isolated DynamoDB access
- Customer-owned Meta Embedded Signup with tenant-specific WhatsApp credentials
- Customer subscription/trial entitlement APIs and Razorpay checkout integration (provider setup and live verification pending)
- Platform-owner customer search and lifetime or time-limited Free Pro access controls
- Persistent pin, archive, restore, and mark-as-read actions
- Long-press and multi-select chat deletion
- Long-press/right-click message actions, reply, text copy/forward, message pinning, and owner-only message deletion
- Pinned-message filter and selection toolbar for message forwarding/deletion
- Chat filters, paged chat/message history, and per-conversation search
- Owner-managed contacts, plus WhatsApp contact names received in webhook payloads
- Incoming and outgoing images, video, audio, and supported documents
- Authenticated media retrieval through five-minute signed object URLs
- First-inbound greeting with duplicate protection and service-window checks
- Live backend diagnostics for WhatsApp, DynamoDB, and S3 configuration
- Light, dark, and system appearance preferences
- FCM Web Push integration for incoming WhatsApp text messages; Android background delivery requires device testing

## Current integration scope

Text, images, video, audio files, and supported documents use the official Cloud API. Client uploads are limited to 3 MiB to fit the configured Lambda request path; incoming media retrieval is capped at 16 MiB. Media types are checked by MIME and content signature on the backend. Customer media is written to the existing AWS S3 bucket `joy-inbox-business-media-2026` under `tenants/<tenantId>/messages/<chatId>/<messageId>`. Authenticated media requests validate that tenant prefix and return five-minute S3 signed URLs. The intended bucket privacy policy and Lambda execution-role permissions still require live AWS verification. Firebase Storage is not part of the runtime media path.

The inbox loads conversations and messages from DynamoDB and loads older pages on demand. Each customer workspace is partitioned by its authenticated Cognito `sub`; API requests derive the tenant from the verified token rather than trusting a client-supplied tenant ID. Chat, message, contact, and settings operations are server-side. Replies retain a quote snapshot and WhatsApp message reference. Forwarding resends text as a new message; media forwarding and a native forwarded marker are not supported. The Cloud API does not expose edit or delete-for-everyone operations.

Push notification support uses Firebase Cloud Messaging only. The owner must enable notifications from Settings; permission is never requested automatically. The Lambda sends data-only FCM messages after a new incoming WhatsApp text message is stored. Device tokens are stored in the authenticated owner's DynamoDB partition; Firebase Authentication, Firestore, and Firebase Storage are not used by the app's runtime data/media paths. The service worker displays background notifications, and the foreground listener displays notifications while Joy Inbox is open; clicking either opens the matching conversation. Android/browser settings control notification sound and may suppress it. Delivery is not considered verified until the Android background/locked-screen test below succeeds.

Greeting messages send once on the first newly received message in a conversation and only while that inbound message is within WhatsApp's 24-hour customer-service window. An attempted greeting is not automatically retried after an ambiguous API failure, preventing duplicate greetings. Check the conversation warning and backend logs if a greeting fails. Approved WhatsApp template management is separate; outbound campaigns are not implemented.

Automatic media-object retention is not configured. The owner must review and set an S3 lifecycle/retention policy for `joy-inbox-business-media-2026` that meets the business's legal and operational requirements before production use. The migration process copies legacy Firebase Storage objects into tenant-scoped S3 keys and retains the Firebase source objects; do not delete legacy data until migration and live media checks are approved.

## Project structure

```text
joy-inbox/
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── context/
│   │   ├── firebase/
│   │   ├── pages/
│   │   ├── services/
│   │   ├── types/
│   │   ├── App.tsx
│   │   ├── index.css
│   │   └── main.tsx
│   ├── public/
│   │   └── firebase-messaging-sw.js
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   ├── tsconfig.app.json
│   ├── tsconfig.node.json
│   └── vite.config.ts
├── backend/
│   ├── src/
│   │   ├── firebase.js
│   │   ├── index.js
│   │   ├── push.js
│   │   ├── security.js
│   │   ├── webhook.js
│   │   └── whatsapp.js
│   ├── .env.example
│   └── package.json
├── firestore.rules
├── storage.rules
├── firestore.indexes.json
├── .gitignore
└── README.md
The checked-in Firebase rules and indexes are legacy migration assets; the current app runtime uses Cognito, DynamoDB, and S3. Firebase remains only for browser push notifications, Firebase Admin FCM delivery, and the explicit one-time legacy migration.

## Deploy and connect

### Deploy the backend to AWS Lambda

From `backend/`, install the production dependency and create a ZIP whose root contains `index.js`:

```sh
cd backend
npm install --omit=dev
OUT=../joy-inbox-lambda-prepared.zip
test ! -e "$OUT" || { echo "Refusing to overwrite $OUT"; exit 1; }
zip -r "$OUT" index.js src node_modules
```

In AWS Lambda, use the Node.js 22 runtime and set the handler to `index.handler`. Do not change the existing Function URL. Production Lambda and Cloudflare deployments require the owner's approval.

The repository documentation describes the Function URL as auth type `NONE`, but read-only unauthenticated probes of its routes returned AWS `403 Forbidden` responses before the Lambda could be confirmed. The live auth type/resource policy therefore needs owner verification; the URL was not changed. In the source, authenticated API routes verify Cognito ID tokens, while Meta and Razorpay webhook routes verify provider signatures. Customer WhatsApp access tokens are stored in tenant-specific AWS Secrets Manager secrets. Other provider secrets are currently read from Lambda environment variables, so use a secure injection process; the code does not resolve secret ARNs at runtime. See the AWS configuration and deployment runbook for exact variable and IAM proposals.

The Lambda uses Cognito for authentication, DynamoDB table `JoyInboxMessages`, and S3 bucket `joy-inbox-business-media-2026` in `ap-south-1`. The platform owner Cognito `sub`, Meta app and Embedded Signup configuration, Razorpay credentials and merchant-created plan IDs must be supplied by the owner; do not infer or fabricate them. Firebase Admin credentials are needed only if FCM delivery or the one-time legacy data migration is enabled, not for chat storage or customer media.

### Configure the WhatsApp webhook

In the Meta developer dashboard, configure the callback URL as the Lambda Function URL followed by `/webhook`, for example `https://YOUR_FUNCTION_ID.lambda-url.YOUR_REGION.on.aws/webhook`. Use the same `WHATSAPP_VERIFY_TOKEN` value configured in Lambda, then subscribe the WhatsApp webhook to the `messages` field.

Meta's verification request is handled by `GET /webhook`; incoming events are handled by `POST /webhook`. The endpoint accepts signed webhook requests only, so `META_APP_SECRET` must match the Meta app that owns the WhatsApp configuration.

### Configure the frontend and test

Set frontend values from `frontend/.env.example`, including `VITE_API_BASE_URL` as the unchanged Lambda Function URL without a path suffix. Configure the Cognito callback/sign-out origins to match the deployed frontend and set the matching origin in Lambda's `CORS_ORIGINS`. Sign in with the Cognito platform-owner account for owner-only customer-access management.

The Cloudflare Pages project serves from the domain root, so its Vite build uses `/` as the asset base by default. The repository's GitHub Pages workflow is a separate workflow and is not evidence that Cloudflare Pages has been configured or deployed.

### Configure FCM Web Push

1. In Firebase Console, open **Project settings → Cloud Messaging** and create a Web Push certificate key pair if one is not already configured. Copy its public key into `VITE_FIREBASE_VAPID_KEY`; it is a public web configuration value, not a service-account credential.
2. Keep the existing Firebase web configuration and messaging sender ID aligned with the FCM project. Enable Firebase Cloud Messaging HTTP v1 and configure a Firebase Admin service account for the Lambda only if push delivery is enabled.
3. For local/Codespaces development, add `VITE_FIREBASE_VAPID_KEY` to `frontend/.env.local`. Open the app over the HTTPS forwarded Codespaces URL, allow that origin to use notifications, then enable notifications from Joy Inbox Settings. Notification permission must be granted by a user gesture.
4. For GitHub Pages, add the public frontend `VITE_*` settings from `docs/ENVIRONMENT_VARIABLES.md` as repository Actions variables. Both Pages workflows build `frontend/dist` using these variables; HTTPS is required for service workers and Web Push. The Firebase Admin service-account values are backend-only and must never be added as `VITE_*` variables.
5. FCM device tokens are stored in DynamoDB by the authenticated backend; Firestore rules do not control current application access. Include `src/push.js` in the Lambda package if push delivery is enabled, and deploy only with approval.

Test by enabling notifications on an Android device, minimizing/closing Joy Inbox, locking the screen, and sending a new inbound WhatsApp text from a separate phone. Confirm one notification shows the sender and preview, and tapping it opens the right conversation. Check Android's site/app notification sound settings; the Web Notifications API does not let the app override the OS's notification sound policy. This end-to-end Android test cannot be performed from GitHub Codespaces, and push delivery should not be considered verified until it passes.

The owner must supply and verify the Meta App ID, Embedded Signup configuration ID, supported Graph API version, Razorpay test credentials, and merchant-created monthly plan IDs. Live messaging, S3 media, payment, webhook, and Meta signup behavior are not verified by local tests; they require owner-provided provider configuration and/or approved deployment. Do not deploy production without approval. Test attachments smaller than 3 MiB and incoming media smaller than 16 MiB against the existing S3 bucket. WhatsApp requires an approved template for business-initiated messages outside the 24-hour service window.
