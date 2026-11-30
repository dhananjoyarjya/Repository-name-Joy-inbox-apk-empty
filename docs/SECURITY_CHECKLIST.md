# Security Checklist

## Source-level controls

- [x] Cognito bearer token verification; tenant ID comes from the verified `sub`.
- [x] DynamoDB tenant partitioning and server-side API access.
- [x] New S3 media uses tenant-scoped keys; reads resolve the message in the authenticated tenant partition.
- [x] Meta webhook HMAC verification.
- [x] Razorpay checkout HMAC verification and raw-body webhook HMAC verification.
- [x] Razorpay webhook deduplication distinguishes recurring payment IDs and records completion after processing.
- [x] Admin search and entitlement mutation APIs enforce platform-owner authorization server-side.
- [x] Tenant WhatsApp credentials stored under per-tenant Secrets Manager names.
- [x] Legacy media migration retains source data and conditionally avoids overwriting S3 destination objects.
- [ ] Run/test S3 migration with real source/destination data; inspect copy counts and sample objects.

## Owner-controlled deployment validation

- [ ] Verify live Lambda env, role policy, DynamoDB table, S3 bucket privacy/encryption, and CloudWatch logging.
- [ ] Confirm S3 retention/lifecycle policy and preserve existing objects.
- [ ] Verify the existing Lambda Function URL and required live route responses without changing the URL.
- [ ] Run cross-tenant API, webhook, signed-media, outbound-message, and subscription-entitlement tests against an approved non-production setup.
- [ ] Test Meta Embedded Signup with the actual Meta app/config and two distinct tenant connections.
- [ ] Test Razorpay with actual test-mode key/plan IDs, payment verification, webhook delivery, duplicate replay, and recurring charges.
- [ ] Verify Cloudflare's deployed public variables and Cognito callback/sign-out origins.
- [ ] Verify Android background/locked-screen FCM delivery.

Never log or expose access tokens, webhook secrets, Razorpay secrets, Cognito refresh tokens, private keys, payment payloads, or private media.
