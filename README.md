# JOY INBOX

JOY INBOX is a private WhatsApp Cloud API customer-support inbox.

## Project stack

### Frontend
- React
- TypeScript
- Vite
- Tailwind CSS
- Amazon Cognito Hosted UI (Authorization Code + PKCE)
- Firebase Cloud Messaging (push delivery only)
- Lucide Icons

### Backend
- Node.js 22
- AWS Lambda
- Amazon Cognito ID token verification
- Amazon DynamoDB
- Amazon S3
- AWS Secrets Manager
- WhatsApp Cloud API
- Firebase Admin SDK (FCM and one-time legacy data migration only)

## Features

- Owner authentication
- Real-time chat list
- Real-time text message history
- Incoming WhatsApp text messages
- Outgoing WhatsApp text messages
- Saved Quick Replies
- Quick Reply search
- Slash shortcut in the message composer
- Tenant-scoped DynamoDB access through authenticated backend APIs
- Persistent pin, archive, restore, and mark-as-read actions
- Long-press and multi-select chat deletion
- Long-press/right-click message actions, reply, text copy/forward, message pinning, and owner-only message deletion
- Pinned-message filter and selection toolbar for message forwarding/deletion
- Chat filters, paged chat/message history, and per-conversation search
- Owner-managed contacts, plus WhatsApp contact names received in webhook payloads
- Incoming and outgoing images, video, audio, and supported documents
- Tenant-scoped Amazon S3 media and five-minute signed object URLs
- First-inbound greeting with duplicate protection and service-window checks
- Live backend diagnostics for WhatsApp, DynamoDB, and S3 configuration
- Light, dark, and system appearance preferences
- FCM Web Push integration for incoming WhatsApp text messages; Android background delivery requires device testing

## Current integration scope

Text, images, video, audio files, and supported documents use the official Cloud API. Client uploads are limited to 3 MiB to fit the configured Lambda request path; incoming media retrieval is capped at 16 MiB. Media types are checked by MIME and content signature on the backend. New media is stored in the private S3 bucket `joy-inbox-business-media-2026` under `tenants/<cognito-sub>/messages/<chat>/<message>`. Authenticated media reads first resolve the message from the caller's DynamoDB tenant partition and then return a five-minute S3 signed URL. Firebase Storage is not used by application media APIs. The one-time legacy migration copies existing Firebase Storage media into S3 without deleting source data and does not overwrite an existing destination object.

The inbox initially listens to the latest 50 conversations and messages, and loads older pages on demand. Conversation, message, contact, and settings records are stored in DynamoDB under `OWNER#<authenticated-cognito-sub>` and accessed through authenticated Lambda APIs. `/chat-state` persists chat pin, archive, restore, and read-state changes. `/message-state` persists message pins; `/delete-messages` deletes selected messages only from the caller's tenant partition. `/delete-chats` permanently removes selected conversations and their messages; contacts and settings remain untouched. Replies send the selected message reference to the API, which resolves the message's WhatsApp ID and stores a quote snapshot. The inbox renders that snapshot after refresh and can jump to the original message. Forwarding resends text as a new message; media forwarding and a native forwarded marker are not supported. The Cloud API does not expose edit or delete-for-everyone operations, so those actions are unavailable. API credentials and all chat/message writes remain server-only.

Push notifications use Firebase Cloud Messaging and Firebase Admin SDK only; authentication, application records, media, and APIs use Cognito and AWS. The signed-in user enables notifications from Settings; permission is never requested automatically. Lambda sends data-only FCM messages only after storing a new incoming WhatsApp text message. Device tokens are stored in the user's DynamoDB partition and are not directly accessible to browser clients. The service worker suppresses a system notification while an app window is visible and routes a clicked notification to the matching conversation. Android/browser settings control notification sound and may suppress it. Delivery is not considered verified until the Android background/locked-screen test below succeeds.

Greeting messages send once on the first newly received message in a conversation and only while that inbound message is within WhatsApp's 24-hour customer-service window. An attempted greeting is not automatically retried after an ambiguous API failure, preventing duplicate greetings. Check the conversation warning and backend logs if a greeting fails. This does not implement approved message templates or outbound campaigns.

Automatic media-object retention is not configured. The platform owner must set an S3 lifecycle/retention policy for `joy-inbox-business-media-2026` that meets legal and operational requirements before storing production customer media.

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
## Deploy and connect

### Deploy the backend to AWS Lambda

From `backend/`, install the production dependency and create a ZIP whose root contains `index.js`:

```sh
cd backend
npm install --omit=dev
zip -qr ../joy-inbox-lambda-latest.zip index.js src node_modules
```

Use the existing Lambda function `joy-inbox-api` with Node.js 22 and handler `index.handler`. Do not create a new Function URL or upload the package without owner approval. The existing Function URL recorded in [`docs/AWS_CONFIGURATION.md`](./docs/AWS_CONFIGURATION.md) must remain unchanged. Set `CORS_ORIGINS` to the exact deployed frontend origin.

Configure Lambda environment variables from [`backend/.env.example`](./backend/.env.example) and the detailed inventory in [`docs/ENVIRONMENT_VARIABLES.md`](./docs/ENVIRONMENT_VARIABLES.md). The handler verifies Cognito ID tokens and Meta webhook signatures. Firebase Admin credentials are used for FCM delivery and legacy migration only; they are not used for authentication, application storage, or media.

Customer media uses S3 bucket `joy-inbox-business-media-2026`; grant the Lambda role only the required bucket object operations and apply the approved retention policy. The legacy Firebase Storage bucket is needed only if the owner runs the copy-only migration script.

### Configure the WhatsApp webhook

In the Meta developer dashboard, configure the callback URL as the Lambda Function URL followed by `/webhook`, for example `https://YOUR_FUNCTION_ID.lambda-url.YOUR_REGION.on.aws/webhook`. Use the same `WHATSAPP_VERIFY_TOKEN` value configured in Lambda, then subscribe the WhatsApp webhook to the `messages` field.

Meta's verification request is handled by `GET /webhook`; incoming events are handled by `POST /webhook`. The endpoint accepts signed webhook requests only, so `META_APP_SECRET` must match the Meta app that owns the WhatsApp configuration.

### Configure the frontend and test

Set the Cognito Hosted UI, owner-sub, Meta public app/config IDs, Firebase Messaging, and API URL values from [`frontend/.env.example`](./frontend/.env.example). `VITE_API_BASE_URL` must be the existing Lambda Function URL without a route suffix. Configure the Cognito app client's callback/sign-out origins to the deployed frontend origin and set that same origin in Lambda's `CORS_ORIGINS`. Build and deploy only after owner approval.

The Admin Customers entry is shown only when the authenticated Cognito `sub` matches `VITE_COGNITO_OWNER_SUB`; the backend independently checks platform-owner identity on customer search and entitlement mutation routes. Meta Embedded Signup requires the real app ID and Embedded Signup configuration ID from the owner's Meta developer account. Razorpay checkout additionally requires the real merchant key and monthly plan IDs; placeholders are not valid configuration.

The Cloudflare Pages project serves from the domain root, so its Vite build uses `/` as the asset base by default. The GitHub Pages workflow sets `GITHUB_PAGES=true` to build with the repository-path base.

### Configure FCM Web Push

1. In Firebase Console, open **Project settings → Cloud Messaging** and create a Web Push certificate key pair if one is not already configured. Copy its public key into `VITE_FIREBASE_VAPID_KEY`; it is a public web configuration value, not a service-account credential.
2. Keep the existing Firebase web configuration and messaging sender ID aligned with this same Firebase project. Ensure Firebase Cloud Messaging HTTP v1 is enabled and the Lambda service-account identity has the `cloudmessaging.messages.create` permission.
3. For local/Codespaces development, add `VITE_FIREBASE_VAPID_KEY` to `frontend/.env.local`. Open the app over the HTTPS forwarded Codespaces URL, allow that origin to use notifications, then enable notifications from Joy Inbox Settings. Notification permission must be granted by a user gesture.
4. For GitHub Pages builds, set the Actions variable `VITE_FIREBASE_VAPID_KEY`; set Cognito and Meta public configuration variables as listed in the workflow. Cognito callback/sign-out origins must match the hosted app. HTTPS is required for service workers and Web Push.
5. FCM tokens are stored in DynamoDB by the authenticated Lambda API; Firestore/Storage rules do not control the active application data path. Repackage the backend with the Lambda ZIP instructions so `src/push.js` is included, then deploy only with approval.

Test by enabling notifications on an Android device, minimizing/closing Joy Inbox, locking the screen, and sending a new inbound WhatsApp text from a separate phone. Confirm one notification shows the sender and preview, and tapping it opens the right conversation. Check Android's site/app notification sound settings; the Web Notifications API does not let the app override the OS's notification sound policy. This end-to-end Android test cannot be performed from GitHub Codespaces, and push delivery should not be considered verified until it passes.

Run `npm test --prefix backend`, `npm test --prefix frontend`, and `npm run build --prefix frontend`. Live tests of Cognito, WhatsApp, Meta signup, Razorpay checkout/webhooks, S3, and push require owner-controlled credentials/resources and an approved deployment. Do not send production messages or run real payments without explicit owner approval.
