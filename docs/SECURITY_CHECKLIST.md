# Security Checklist

- [x] Cognito bearer-token verification
- [x] Tenant ID derived from verified Cognito identity
- [x] Tenant-scoped DynamoDB partition keys
- [x] Tenant-scoped S3 key prefix
- [x] Meta webhook HMAC verification
- [x] Razorpay webhook HMAC helper
- [x] Admin free grant owner-only backend check
- [ ] AWS resource policy attached and verified
- [ ] Customer secrets created only in AWS Secrets Manager
- [ ] Cross-tenant endpoint tests
- [ ] Razorpay signed checkout and webhook end-to-end tests
- [ ] Meta Embedded Signup live validation
- [ ] Production webhook idempotency replay test
- [x] Backend dependencies audit clean
- [x] Frontend dependency audit clean

Never log access tokens, webhook secrets, Razorpay secrets, Cognito refresh tokens, or private media payloads.
