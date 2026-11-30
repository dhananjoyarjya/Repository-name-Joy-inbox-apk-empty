# Deployment and verification runbook

## Production is not authorized

- Do not upload a Lambda ZIP or change the current Function URL.
- Do not deploy Cloudflare Pages.
- Do not use live Razorpay keys, send production WhatsApp messages, or register a production Meta webhook during validation.
- `docs/AWS_CONFIGURATION.md` and `docs/ENVIRONMENT_VARIABLES.md` distinguish repository candidates from owner-supplied values and live verification.

## Local checks

```bash
npm test --prefix backend
npm test --prefix frontend
npm run build --prefix frontend
npm audit --prefix backend
npm audit --prefix frontend
```

The audits may report advisories; review severity and fix availability rather than treating an audit command's exit code as proof of safety.

## Prepare a Lambda package without overwriting the old ZIP

The handler is `index.handler`; the ZIP root must contain `index.js`, `src/`, and production `node_modules/`.

```bash
cd backend
OUT=../joy-inbox-lambda-prepared.zip
test ! -e "$OUT" || { echo "Refusing to overwrite $OUT"; exit 1; }
zip -qr "$OUT" index.js src node_modules
unzip -l "$OUT"
```

The repository already contains a separate root-level `joy-inbox-lambda.zip`; do not overwrite or upload it. Keep the newly prepared package separate for owner review. Packaging is not deployment approval.

## Build Cloudflare Pages assets without deploying

Run `npm run build --prefix frontend`; Vite writes the static site to `frontend/dist`. Use the owner's confirmed public build variables from `docs/ENVIRONMENT_VARIABLES.md`. This produces build output only and does not publish to Cloudflare. The repository GitHub Pages workflow is separate and does not verify Cloudflare configuration.

## Existing Function URL read-only checks

The repository candidate URL is `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/`. Do not change it. In this work session, unauthenticated `GET /status`, `/subscription`, `/chats`, `/whatsapp/connection`, and `/webhook` all returned AWS `403 Forbidden`, before route-specific responses. This confirms the URL host responds, but not the Function URL authorization/resource policy, Lambda invocation, or any API route. The owner must inspect the live AWS configuration.

Do not invoke state-changing routes or test live Razorpay, Meta, WhatsApp, or S3 operations until the owner provides authorized test accounts and explicitly approves those tests. AWS account-level verification requires owner access; no AWS CLI credentials are assumed.

## Owner actions before any production deployment

1. Verify the AWS account, region, Lambda, unchanged Function URL, Cognito identifiers, DynamoDB table, S3 bucket and execution role.
2. Review and apply the least-privilege IAM proposal in `docs/AWS_CONFIGURATION.md`; confirm the S3 bucket remains private and retention/legal requirements.
3. Configure real Meta App ID/Embedded Signup configuration, supported Graph API versions, webhook settings and owner-controlled test WABA.
4. Configure Razorpay test credentials, merchant-created plan IDs and webhook settings; verify test checkout and signed webhook delivery.
5. Configure Cloudflare Pages variables and run customer/team tenant tests in an approved test environment.
6. Approve deployment explicitly. No production deployment is part of this runbook's validation.
