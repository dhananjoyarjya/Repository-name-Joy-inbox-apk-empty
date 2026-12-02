# Deployment and verification runbook

## Production is not authorized

- Do not upload a Lambda ZIP or change the current Function URL.
- Do not deploy Cloudflare Pages.
- Do not use live Razorpay keys, send production WhatsApp messages, or register a production Meta webhook during validation.
- `docs/AWS_CONFIGURATION.md` and `docs/ENVIRONMENT_VARIABLES.md` distinguish repository candidates from owner-supplied values and live verification.
- The new API Gateway template is not deployed; applying it requires explicit owner approval.

## Local checks

```bash
npm test --prefix backend
npm test --prefix frontend
npm run build --prefix frontend
npm audit --prefix backend
npm audit --prefix frontend
```

The audits may report advisories; review severity and fix availability rather than treating an audit command's exit code as proof of safety.

## Prepare a Lambda package without overwriting the existing ZIP

The handler is `index.handler`; the ZIP root must contain `index.js`, `src/`, and production `node_modules/`.

```bash
cd backend
OUT=../joy-inbox-lambda-reviewed.zip
test ! -e "$OUT" || { echo "Refusing to overwrite $OUT"; exit 1; }
zip -qr "$OUT" index.js src node_modules
unzip -l "$OUT"
unzip -t "$OUT"
```

The repository already contains `joy-inbox-lambda.zip` and `joy-inbox-cognito-trigger.zip`; preserve both. The PostConfirmation trigger is optional because lazy Cognito workspace creation already exists, so it is not required for this API release. Keep any newly prepared package separate for owner review. Packaging is not deployment approval.

## Build frontend assets without deploying

Run `npm run build --prefix frontend`; Vite writes the static site to `frontend/dist`. Use the owner's confirmed public build variables from `docs/ENVIRONMENT_VARIABLES.md`. This produces build output only and does not publish to Cloudflare or GitHub Pages. The repository GitHub Pages workflows do not verify Cloudflare configuration.

## Retention backfill (dry-run only)

The script scans existing eligible DynamoDB records and reports planned TTL/tag updates without writing by default:

```bash
cd backend
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages JOY_INBOX_MEDIA_BUCKET=joy-inbox-business-media-2026 node scripts/backfill-retention.js
```

Do not pass `--apply` without explicit owner approval and verified AWS credentials. Before applying, review all inventory counts and ensure the Lambda role has DynamoDB `Scan`/`UpdateItem` and S3 `GetObjectTagging`/`PutObjectTagging`. Enabling DynamoDB TTL or S3 lifecycle later can permanently delete expired records/objects; follow the approval and safeguards in `docs/AWS_CONFIGURATION.md`.

## API Gateway and Cloudflare release gate

The proposed API Gateway HTTP API template is `infra/api-gateway-http-api.yaml`. It targets the existing Lambda ARN and only creates API Gateway resources plus a scoped Lambda invoke permission. Do not apply it until an owner confirms AWS account, IDs, origin and change set. When approved, set Cloudflare `VITE_API_BASE_URL` to the CloudFormation `ApiBaseUrl` output. Preserve the existing Function URL until the new endpoint passes live tests; do not set its auth to `NONE`.

The Cloudflare Pages workflow supports manual dispatch. Push-triggered deploys are disabled unless repository Actions variable `CLOUDFLARE_AUTO_DEPLOY_ENABLED=true`. Before enabling that variable, configure GitHub **Settings → Environments → production → Required reviewers** and add the Cloudflare token/variables. Confirm the production environment protection is active; a workflow environment without required reviewers does not pause deployment.

## Existing Function URL read-only checks

The repository candidate URL is `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/`. Do not change it. In this work session, unauthenticated `GET /status`, `/subscription`, `/chats`, `/whatsapp/connection`, and `/webhook` all returned AWS `403 Forbidden`, before route-specific responses. This confirms the URL host responds, but not the Function URL authorization/resource policy, Lambda invocation, or any API route. The owner must inspect the live AWS configuration.

Do not invoke state-changing routes or test live Razorpay, Meta, WhatsApp, or S3 operations until the owner provides authorized test accounts and explicitly approves those tests. AWS account-level verification requires owner access; no AWS CLI credentials are assumed.

## Owner actions before any production deployment

1. Verify the AWS account, region, Lambda, Function URL auth type, Cognito identifiers, DynamoDB table, S3 bucket and execution role.
2. Resolve Cognito hosted login settings using the checks in `docs/AWS_CONFIGURATION.md`; the generic `invalid_request` response is not enough to identify the live misconfiguration.
3. Review the non-destructive API Gateway change set and least-privilege IAM proposal; confirm the S3 bucket remains private and retention/legal requirements.
4. Configure Meta app and Embedded Signup values, webhook settings and an owner-controlled test WABA.
5. Store Razorpay Test Mode credentials, webhook secret and real merchant-created plan IDs in Secrets Manager; run only approved test payments and signed webhook tests. A ₹1 refundable-authorization flow and customer refund feature are not implemented or verified.
6. Configure protected Cloudflare GitHub environment values and reviewer approval, then run customer/team/tenant tests in an approved test environment.
7. Approve any production deployment explicitly. No AWS, Cognito, Cloudflare, Meta or Razorpay changes are part of this local validation.
