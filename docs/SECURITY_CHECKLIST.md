# Security Checklist

## Source review and local tests

- [x] Cognito ID-token verification; workspace identity is derived from verified claims.
- [x] Platform-owner grant/revoke/search authorization is checked server-side as well as in the UI.
- [x] DynamoDB repository operations use the authenticated owner's partition.
- [x] Customer S3 media uses tenant-prefixed object keys; customer reads reject legacy and cross-tenant keys.
- [x] Meta incoming webhook signature verification uses the raw request body.
- [x] Incoming webhook phone-number mapping selects the tenant; unknown phone IDs are ignored, with exact-match legacy owner fallback only.
- [x] Customer outbound text, media, template, greeting, and automation calls use tenant WhatsApp credentials and subscription quota in source; focused routing/quota tests pass.
- [x] Razorpay checkout and webhook HMAC checks, captured-payment verification, idempotency/retry, and tenant subscription mapping have mocked tests.
- [x] Backend tests: 39 passed; frontend tests: 3 passed.
- [x] Frontend build/type check passed.
- [x] Backend and frontend dependency audits reported zero vulnerabilities.

## Live controls still requiring the owner

- [ ] Confirm the Lambda Function URL authorization type/resource policy. Read-only unauthenticated route probes returned AWS `403 Forbidden`; the routes were not reached or verified.
- [ ] Verify the actual AWS account, role attachments, DynamoDB table, S3 bucket privacy/encryption/versioning/lifecycle, and tenant object access.
- [ ] Apply reviewed least-privilege IAM. The proposal includes DynamoDB `Scan` because platform-owner customer search uses it.
- [ ] Supply and verify Meta App/config IDs, Graph API version, test WABA, webhook settings, and tenant-specific connection behavior.
- [ ] Supply Razorpay test credentials, actual merchant-created plan IDs, and webhook configuration; run test checkout and signed provider webhook.
- [ ] Run authenticated cross-tenant API, inbound webhook, media, entitlement, and outbound-message checks against an approved non-production AWS environment.
- [ ] Verify FCM delivery and Android background behavior if FCM remains enabled.
- [ ] Set and approve S3 retention/lifecycle requirements before production use.

Never log or expose access tokens, webhook secrets, Razorpay secrets, Cognito refresh tokens, or private media payloads. Do not deploy production or change the existing Function URL without explicit owner approval.
