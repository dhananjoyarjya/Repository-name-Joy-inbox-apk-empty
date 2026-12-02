# Implementation Status

## Implemented in the current worktree

- Platform-owner customer search and lifetime or time-limited Free Pro grants/revocation. Both the UI and backend restrict operations to the configured authenticated platform-owner subject.
- Customer-facing Meta Embedded Signup, registration-PIN flow, tenant connection display, per-tenant Secrets Manager token storage, and phone-number-to-tenant webhook mapping.
- Customer media writes to the configured AWS S3 bucket using tenant-prefixed keys. The migration copies/rekeys media without deleting Firebase/S3 source objects.
- Razorpay subscription creation/cancellation, checkout HMAC and captured-payment verification, raw-body webhook signature verification, deduplication/retry handling, and tenant subscription/payment updates.
- Tenant-bound DynamoDB access, outbound WhatsApp credentials, webhook routing, and signed media-read checks, with focused tests added for those boundaries.
- AWS environment/IAM proposals and architecture/audit documentation. These are preparation only, not live account configuration.

## Local verification completed

- Backend: 39 tests pass, including mocked Razorpay create/cancel/checkout/webhook, webhook tenant routing, tenant WhatsApp text/media/template credential routing, automated-reply quota enforcement, admin entitlement authorization, owner media fallback, and S3 prefix rejection.
- Frontend: 3 tests pass.
- Frontend TypeScript production build: `tsc -b` and Vite production build pass.
- Backend and frontend `npm audit`: zero reported vulnerabilities after adding a backend lockfile from the unchanged dependency manifest.
- Lambda package: prepared separately from the existing root ZIP; archive integrity check passed.
- `git diff --check`: passed.

Local test mocks and a static build do not prove live Cognito, AWS, Meta, Razorpay, WhatsApp, FCM, or S3 behavior. The validation environment used Node.js 24.22.2 although the Lambda target is Node.js 22.x.

## Blocked on owner action / not live verified

- AWS CLI/credentials were unavailable. The five read-only unauthenticated probes of `/status`, `/subscription`, `/chats`, `/whatsapp/connection`, and `/webhook` returned AWS `403 Forbidden`, so the Function URL's live authorization/resource policy and Lambda route execution could not be verified. No URL change was made.
- S3 account/bucket existence, privacy, encryption, versioning, lifecycle/retention, IAM permissions, and live media operations remain unverified.
- Meta Embedded Signup needs the owner's actual Meta App ID, Embedded Signup configuration ID, supported Graph API version, webhook configuration, and test WABA. Live signup/tenant connections were not performed.
- Razorpay needs owner-provided test keys, webhook secret, merchant-created monthly plan IDs, and a test merchant account. No real checkout or provider webhook was run.
- No production Lambda or Cloudflare deployment was performed. The source-built Cloudflare assets use only whatever public environment values were available to the local build; they are not deployed.
- The exact AWS resource account ID is needed to finalize the IAM policy ARNs. Existing role policies must be reviewed before attaching any proposal.

## Master-prompt follow-up

- New verified Cognito customers now receive an automatic Lite 7-day trial immediately when their workspace is created or first lazily verified.
- Cognito callback handling now displays OAuth authorization errors and removes temporary PKCE/OAuth state; the canonical redirect default is `https://joy-inbox.pages.dev`.
- A separate PostConfirmation trigger is optional because lazy API workspace creation already provides duplicate-safe workspace and trial creation. An idempotent trigger package is prepared but is not deployed.
- The clean API Lambda ZIP and separate Cognito trigger ZIP both pass archive integrity checks.
- AWS, Cognito, Cloudflare, Meta and Razorpay live behavior remains blocked until account credentials and owner approval are available.

## Commit and worktree state

- Base/latest existing commit: `a4033ba` (`Harden tenant billing and media boundaries`).
- No new commit was created. Application/documentation changes remain uncommitted in the worktree.
- An existing root `package-lock.json` modification was present at task start and has not been intentionally changed. `backend/package-lock.json` was added to make dependency auditing/release resolution reproducible.
