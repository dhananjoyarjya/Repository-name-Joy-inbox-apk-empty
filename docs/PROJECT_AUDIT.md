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
| Razorpay Secrets Manager configuration | Implemented for test secret ID/schema with live-mode guard; Lambda rejects environment-only platform keys | Mocked Secrets Manager load/mode enforcement passes; AWS IAM and secret not configured |
| ₹1 authorization/refund and customer refunds | Not implemented | Merchant/provider behavior and owner consent still require validation |
| Tenant isolation | Auth-derived partitioning and provider/media tenant routing reviewed; automated customer replies now reserve quota | Focused tests pass; live cross-tenant test remains required |
| Retention enforcement | TTL attributes, S3 retention tags and dry-run-by-default backfill implemented | Focused policy/backfill tests pass; AWS TTL/lifecycle not enabled |
| API Gateway architecture | Non-destructive HTTP API/JWT authorizer CloudFormation template added | Template source reviewed; not applied or live verified |
| Cloudflare Pages deployment | GitHub Actions Wrangler workflow added with a production environment | Not run; production reviewers/token/variables require owner configuration |
| Existing Function URL/routes | URL unchanged; owner confirms auth type `AWS_IAM` | All five unauthenticated probes returned AWS `403 Forbidden` before route behavior could be verified |
| Lambda/Cloudflare builds | New API Lambda ZIP and frontend build prepared locally | Archive/build checks pass; no production deployment |

## Local verification evidence

- Backend: 64/64 tests pass.
- Frontend: 3/3 tests pass.
- Frontend production TypeScript/Vite build passes.
- Backend and frontend dependency audits each report zero vulnerabilities.
- Prepared Lambda ZIP passes `unzip -t`.
- `git diff --check` passes.
- Validation ran under Node.js 24.22.2, not the Lambda's documented Node.js 22.x runtime.

These are source and mock-based checks. They do not prove live Cognito, DynamoDB, S3, Lambda, Meta, Razorpay, WhatsApp, or FCM behavior.

## Live read-only probe status

- `2026-12-02`: well-formed Cognito authorization probes for the supplied Pages hostname and two older repository candidate origins all redirected to the Cognito `invalid_request` page. The endpoint is responding, but the live app-client/domain configuration is not verified; the generic error does not identify which Cognito setting is responsible.
- `2026-12-02`: `https://repository-name-joy-inbox-apk-empty.pages.dev/` returned HTTP 200. This confirms the hostname serves a page, not that its Git connection, build settings, bundled environment, or deployment source are correct.
- `2026-12-02`: the candidate Lambda Function URL returned AWS `403 Forbidden` with `AccessDeniedException`; the owner confirms `AWS_IAM`, which does not accept the frontend Cognito bearer token. Authenticated route execution remains blocked until API Gateway is configured or another approved architecture is adopted.
- AWS CLI credentials were unavailable, so live Cognito, DynamoDB, S3, IAM, Secrets Manager and Lambda configuration cannot be claimed as inspected or changed.

## Remaining owner actions

1. Verify the AWS account, live resources, Lambda execution role, current Function URL authorization/resource policy, and Cloudflare project configuration. Do not change the Function URL.
2. Resolve the `403` by reviewing and (with approval) applying the API Gateway HTTP API/JWT authorizer template; do not make the Lambda Function URL public with `NONE`.
3. Verify Cognito domain/branding, app-client PKCE/code grant, scopes and exact callback/sign-out URLs to resolve the observed `invalid_request`; the root cause is not confirmed.
4. Confirm S3 private-access controls, encryption, versioning, lifecycle/retention, and permission scope; review the dry-run backfill before any TTL/tag apply.
5. Provide Meta App ID, Embedded Signup configuration ID, supported Graph API version, webhook settings, and authorized test WABA.
6. Store Razorpay Test Mode credentials, actual merchant-created test plan IDs and webhook secret in Secrets Manager; execute approved test checkout/webhook verification. ₹1 authorization/refund and customer refund support remain incomplete.
7. Configure Cloudflare Pages environment values and GitHub `production` required reviewers, then approve deployment explicitly. No production deploy was performed.

## Worktree state

The application and documentation changes are uncommitted. The root `package-lock.json` modification was already present and was not intentionally changed. `backend/package-lock.json` was added from the unchanged dependency manifest so the backend dependency audit could run.
