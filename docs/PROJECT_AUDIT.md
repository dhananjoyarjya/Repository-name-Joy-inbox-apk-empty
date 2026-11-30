# Joy Inbox Project Audit

## Audited source baseline

- Baseline commit: `a4033ba` (`Harden tenant billing and media boundaries`)
- Runtime: React 19/TypeScript/Vite frontend; Node.js 22 AWS Lambda backend
- Authentication: Amazon Cognito
- Application records: Amazon DynamoDB `JoyInboxMessages`
- Customer media: Amazon S3 `joy-inbox-business-media-2026`
- Per-tenant WhatsApp tokens: AWS Secrets Manager
- Firebase: FCM delivery and legacy Firestore/Storage migration only

Repository resource names and IDs are not independently verified against AWS/Cloudflare. Do not treat source configuration as a live deployment report.

## Architecture findings and changes

- New media writes and signed reads use the configured S3 client; customer keys are tenant-prefixed.
- Legacy Firebase Storage media remains a migration source. Migration is copy-only and S3 copies use conditional creation to avoid overwriting existing destination keys.
- Admin customer search and Free Pro grant/revoke controls are implemented. The browser hides the controls unless Cognito `sub` matches the configured platform-owner subject; backend APIs independently enforce platform-owner authorization.
- Customer-facing Meta Embedded Signup now collects Meta's auth code/business identifiers and six-digit WhatsApp registration PIN, then calls the tenant-scoped backend onboarding route.
- Razorpay create/verify/cancel handlers are separately routed functions. Checkout verifies the HMAC and retrieves the subscription/payment from Razorpay. Webhook event IDs distinguish recurring charge payment IDs, and event records are written after successful processing to permit retries after processing failures.
- Direct text, media, and template sends reserve tenant quota. Webhook-triggered greeting and workflow sends now also reserve quota for customer tenants; the legacy platform-owner workspace retains its existing exemption.
- README and deployment/audit documents now describe Cognito, DynamoDB, S3, Secrets Manager, and Firebase's limited role accurately.

## Verification state

Local validation on 2026-11-30: backend tests **39/39**, frontend tests **3/3**, frontend TypeScript/production build passed, both production dependency audits reported **0 vulnerabilities**, and `git diff --check` passed. The Lambda review ZIP was generated locally. The frontend build used repository example values and has not been validated against live Cloudflare/Cognito/AWS resources. See [`IMPLEMENTATION_STATUS.md`](./IMPLEMENTATION_STATUS.md).

Anonymous read-only probes reached the repository-recorded Function URL but returned HTTP 403 `AccessDeniedException` before application routing. This does not verify its configured auth mode, deployed version, or routes. Local route dispatch and unit tests do not prove live AWS, Meta, Razorpay, Cloudflare, Android push, or media-migration behavior.

## Owner actions and blockers

- Verify the existing Lambda, unchanged Function URL, region/account, DynamoDB table, S3 bucket, Cognito settings, owner `sub`, and execution-role policies.
- Investigate the existing Function URL's `AccessDeniedException`; confirm its auth mode/resource policy is compatible with the browser's Cognito bearer-token requests. Do not change or recreate the URL without explicit approval.
- Supply actual Meta app ID/secret and Embedded Signup config ID; validate a customer WABA in a Meta-controlled test environment.
- Supply real Razorpay test credentials, webhook secret, and merchant-created monthly plan IDs; run test Checkout and webhook replay.
- Set Cloudflare public build variables, including owner subject and Meta public configuration, and verify Cognito callback origins.
- Review migration dry-run counts and execute copy-only migration only with approved AWS/Firebase credentials.
- Apply an S3 lifecycle policy and verify bucket encryption, public-access block, and existing data.
- Approve any Lambda/Cloudflare production deployment separately; none was performed.
