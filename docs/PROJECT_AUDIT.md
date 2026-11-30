# Joy Inbox Project Audit

## Repository state

- Audited branch: `feature/meta-embedded-signup-multitenant`
- Existing base: `release/joy-inbox-complete-workspace`
- Frontend: React 19, TypeScript, Vite
- Backend: Node.js 22 CommonJS Lambda
- AWS region: `ap-south-1`
- DynamoDB table: `JoyInboxMessages`, PK/SK
- S3 bucket: `joy-inbox-business-media-2026`
- Existing API Lambda: `joy-inbox-api`
- Existing Cognito User Pool: `ap-south-1_LGKtTD04s`

## Architecture

The Lambda entry point is `backend/index.js`, which exports `src/index.js.handler`. The frontend uses Cognito Hosted UI Authorization Code + PKCE and sends the Cognito ID token as a Bearer token. Cognito `sub` is the canonical tenant ID for customers. The owner Cognito sub and active team-member records preserve shared legacy owner access.

The DynamoDB partition convention is `OWNER#<tenant>` for tenant/workspace records. Media objects use `tenants/<tenant>/messages/<chat>/<message>`.

## PR status

- PR #2: open draft, mergeable; branch `release/joy-inbox-complete-workspace`.
- PR #3: open draft, branch `feature/meta-embedded-signup-multitenant`.
- No PR was created or modified as part of this audit.

## Feature status

| Area | Status |
|---|---|
| Cognito customer signup/login | IMPLEMENTED BUT NOT VERIFIED |
| Idempotent customer workspace | IMPLEMENTED BUT NOT VERIFIED |
| Trial policy and backend quota | IMPLEMENTED BUT NOT VERIFIED |
| Tenant DynamoDB isolation | PARTIALLY IMPLEMENTED |
| Owner/team shared access | IMPLEMENTED BUT NOT VERIFIED |
| WhatsApp text/media/template sends | PARTIALLY IMPLEMENTED |
| Meta Embedded Signup backend | IMPLEMENTED BUT NOT VERIFIED |
| Customer WABA Secrets Manager storage | IMPLEMENTED BUT NOT VERIFIED |
| Incoming webhook tenant routing | IMPLEMENTED BUT NOT VERIFIED |
| S3 tenant media | PARTIALLY IMPLEMENTED |
| Razorpay module/signatures | IMPLEMENTED BUT NOT VERIFIED |
| Verified Razorpay subscription activation | NOT IMPLEMENTED |
| Admin free access backend | IMPLEMENTED BUT NOT VERIFIED |
| Admin free access UI | NOT IMPLEMENTED |
| Cloudflare deployment | IMPLEMENTED BUT NOT VERIFIED |
| AWS resource verification | BLOCKED — OWNER ACTION REQUIRED |

## Defects repaired

- Fixed literal escaped newline syntax corruption in `backend/src/media.js`.
- Added tenant arguments to incoming media download and tenant-scoped S3 save contracts.
- Wired tenant credentials into text, media, template, greeting and automation send paths.
- Added phone-number-ID-to-tenant webhook resolution and preserved legacy owner fallback.
- Added AWS Secrets Manager tenant credential helpers and named-record support.
- Added Razorpay HMAC helpers and subscription creation scaffolding.
- Removed legacy generic S3 upload/download helpers; customer media now uses only tenant-scoped S3 message keys.
- Added bounded Razorpay subscription mapping and owner-only customer entitlement APIs.
- Upgraded backend Firebase Admin to 14.5.1; frontend no longer includes Firestore packages and uses only modular App/Messaging packages.
