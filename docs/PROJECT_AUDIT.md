# Joy Inbox Project Audit

## Repository and architecture

- Latest existing commit: `a4033ba` (`Harden tenant billing and media boundaries`); no new commit was created.
- Frontend: React 19, TypeScript, Vite.
- Backend: Node.js CommonJS Lambda; deployment target documented as Node.js 22.x.
- Authentication: Amazon Cognito Hosted UI/ID tokens. Customer Cognito `sub` is the tenant identifier; active platform-owner team members retain the shared legacy workspace.
- Application data: DynamoDB `JoyInboxMessages`, `OWNER#<tenant>` partitions.
- Runtime media: AWS S3 bucket candidate `joy-inbox-business-media-2026`; new customer object keys are `tenants/<tenant>/messages/<chat>/<message>`. Firebase Storage is only a legacy migration source, not runtime storage.
- FCM is the remaining Firebase runtime integration. Firebase Admin is also used for the explicit one-time legacy migration.
- AWS resource values are repository candidates until confirmed in the live account.

## Application implementation

| Area | Worktree status | Verification |
|---|---|---|
| Platform-owner customer search | Implemented | Frontend typechecked; backend admin guard tested |
| Lifetime/time-limited Free Pro grants and revoke | Implemented | Backend authorization/plan/tenant tests pass |
| Meta Embedded Signup customer UI | Implemented, owner config missing | Frontend production build passes; no live Meta config |
| Customer WhatsApp credentials/phone routing | Implemented in source | Mock credential-routing and webhook-route tests pass |
| S3 customer media and legacy migration | Tenant-prefixed S3 paths; source objects retained | Local boundary tests pass; live bucket/account not verified |
| Razorpay subscription APIs and checkout | Implemented in source | Mock create/cancel/signature/captured-payment tests pass |
| Razorpay webhook processing | Signature, deduplication/retry and tenant mapping implemented | Mock tests pass; no provider delivery test |
| Tenant isolation | Auth-derived partitioning and provider/media tenant routing reviewed; automated customer replies now reserve quota | Focused tests pass; live cross-tenant test remains required |
| AWS IAM/environment preparation | Proposal and owner checklist documented | Not applied or live verified |
| Existing Function URL/routes | URL unchanged | All five unauthenticated probes returned AWS `403 Forbidden` before route behavior could be verified |
| Lambda/Cloudflare builds | Lambda ZIP and frontend build prepared locally | No production deployment |

## Local verification evidence

- Backend: 39/39 tests pass.
- Frontend: 3/3 tests pass.
- Frontend production TypeScript/Vite build passes.
- Backend and frontend dependency audits each report zero vulnerabilities.
- Prepared Lambda ZIP passes `unzip -t`.
- `git diff --check` passes.
- Validation ran under Node.js 24.22.2, not the Lambda's documented Node.js 22.x runtime.

These are source and mock-based checks. They do not prove live Cognito, DynamoDB, S3, Lambda, Meta, Razorpay, WhatsApp, or FCM behavior.

## Live read-only probe status

- `2026-12-02`: the candidate Cognito authorization URL returned HTTP 403 and redirected to Cognito's `invalid_request` login-unavailable error page.
- The live result proves Cognito rejected the authorization request before the UI could initialize. The owner must inspect App Client settings, callback/sign-out URLs, Managed Login style assignment, domain configuration and CloudTrail.
- `2026-12-02`: both `https://joy-inbox.pages.dev/` and `https://joy-inbox-apk-empty.pages.dev/` returned HTTP 200. Their GitHub/Cloudflare connection state is not proven because Cloudflare API credentials were unavailable.
- `2026-12-02`: the candidate Lambda Function URL returned AWS `403 Forbidden` with `AccessDeniedException`; authenticated route execution remains blocked at the Function URL/resource policy.
- AWS CLI credentials were unavailable, so live Cognito, DynamoDB, S3, IAM, Secrets Manager and Lambda configuration cannot be claimed as inspected or changed.

## Remaining owner actions

1. Verify the AWS account, live resources, Lambda execution role, current Function URL authorization/resource policy, and Cloudflare project configuration. Do not change the Function URL.
2. Resolve the observed `403 Forbidden` at the AWS Function URL front door before attempting authenticated/live route tests.
3. Confirm S3 private-access controls, encryption, versioning, lifecycle/retention, and permission scope; validate migration/media access without deleting source data.
4. Provide Meta App ID, Embedded Signup configuration ID, supported Graph API version, webhook settings, and authorized test WABA.
5. Provide Razorpay test credentials, actual merchant-created monthly plan IDs, and webhook settings; execute a test checkout and signed webhook.
6. Approve deployment explicitly. No production deploy was performed.

## Worktree state

The application and documentation changes are uncommitted. The root `package-lock.json` modification was already present and was not intentionally changed. `backend/package-lock.json` was added from the unchanged dependency manifest so the backend dependency audit could run.
