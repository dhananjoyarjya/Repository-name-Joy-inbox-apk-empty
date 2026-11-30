# AWS Lambda package

The Lambda handler is `index.handler` (Node.js 22.x). The deployment ZIP root must contain `index.js`, `src/`, and production `node_modules/`.

The repository workflow `.github/workflows/build-lambda-deployment.yml` installs production dependencies, runs backend tests, packages the backend, and uploads a versioned artifact. It does not deploy to AWS. Do not upload a package until the owner explicitly approves deployment; do not change the existing Function URL or overwrite the checked-in/root legacy `joy-inbox-lambda.zip`.

To prepare a local ZIP, follow [`docs/DEPLOYMENT_RUNBOOK.md`](../docs/DEPLOYMENT_RUNBOOK.md) and choose a new output path. Review its file list before use.

## Runtime storage

The backend's configured target is the existing S3 bucket `joy-inbox-business-media-2026` in `ap-south-1`. New customer media uses keys under `tenants/<tenant-sub>/messages/<chat>/<message>`. Authenticated retrieval checks the tenant prefix and returns short-lived S3 signed URLs. The live bucket privacy policy has not been checked. Firebase Storage is not part of the application runtime media path.

The migration script can read legacy Firebase Storage objects, copy them into tenant-scoped keys in the existing S3 bucket, and retain all source objects. Do not delete source media during migration. The bucket, IAM permissions, deployed Lambda configuration, and live S3 access remain unverified. Review [`docs/AWS_CONFIGURATION.md`](../docs/AWS_CONFIGURATION.md) before requesting account changes.

## Provider and secret configuration

Use [`docs/ENVIRONMENT_VARIABLES.md`](../docs/ENVIRONMENT_VARIABLES.md) for the variables read by the code. Customer WhatsApp tokens are stored in per-tenant Secrets Manager entries. Platform-level Meta, Razorpay, legacy WhatsApp fallback, and optional Firebase secrets are currently read from Lambda environment variables; the backend does not resolve Secrets Manager ARNs for those values.

The platform owner must provide actual Meta App/config IDs, a supported Graph API version, Razorpay test credentials, and merchant-created monthly plan IDs. Do not use placeholders as values. No live verification or deployment is claimed.
