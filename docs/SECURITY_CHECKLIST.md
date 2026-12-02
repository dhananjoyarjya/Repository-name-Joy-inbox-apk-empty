# Security Checklist

## Source review and local tests

- [x] Cognito ID-token verification; workspace identity is derived from verified claims.
- [x] Platform-owner grant/revoke/search authorization is checked server-side as well as in the UI.
- [x] DynamoDB repository operations use the authenticated owner's partition.
- [x] Customer S3 media uses tenant-prefixed object keys; customer reads reject legacy and cross-tenant keys.
- [x] Meta incoming webhook signature verification uses the raw request body.
- [x] Incoming webhook phone-number mapping selects the tenant; unknown phone IDs are ignored, with exact-match legacy owner fallback only.
- [x] Customer outbound text, media, template, greeting, and automation calls use tenant WhatsApp credentials and subscription quota in source; focused routing/quota tests pass.
- [x] Razorpay checkout and webhook HMAC checks, captured-payment verification, idempotency/retry, tenant subscription mapping, Secrets Manager loading, Lambda secret enforcement, and live-mode guards have mocked tests.
- [x] Retention tier resolution, DynamoDB TTL epoch calculation, and dry-run/apply backfill behavior have focused tests.
- [x] Backend tests: 64 passed, including route auth, CORS allowlisting, and webhook signature rejection; frontend tests: 3 passed.
- [x] Frontend build/type check passed.
- [x] Backend and frontend dependency audits reported zero vulnerabilities.

## Live controls still requiring the owner

- [ ] Deploy/test the API Gateway HTTP API/JWT authorizer design after owner approval. The existing Function URL uses `AWS_IAM`; browser Cognito bearer requests are not SigV4 and are rejected before the Lambda. Do not change auth type to `NONE`.
- [ ] Verify the actual AWS account, role attachments, DynamoDB table, S3 bucket privacy/encryption/versioning/lifecycle, and tenant object access.
- [ ] Apply reviewed least-privilege IAM. The proposal includes DynamoDB `Scan` because platform-owner customer search uses it.
- [ ] Supply and verify Meta App/config IDs, Graph API version, test WABA, webhook settings, and tenant-specific connection behavior.
- [ ] Store Razorpay Test Mode credentials, webhook secret and actual merchant-created plan IDs in Secrets Manager; verify the role permission and run approved test checkout/webhook.
- [ ] Confirm and implement the requested ₹1 authorization/refund and tenant-verified refund flow only after test-mode merchant/method behavior, consent and refund semantics are verified.
- [ ] Run authenticated cross-tenant API, inbound webhook, media, entitlement, and outbound-message checks against an approved non-production AWS environment.
- [ ] Verify FCM delivery and Android background behavior if FCM remains enabled.
- [ ] Review and apply the dry-run retention backfill; enable DynamoDB TTL and carefully filtered S3 lifecycle only after legal/retention approval.

Never log or expose access tokens, webhook secrets, Razorpay secrets, Cognito refresh tokens, or private media payloads. Do not deploy production or change the existing Function URL without explicit owner approval.
