# Deployment and verification runbook

## Approval boundary

Do not upload a Lambda package, change the existing Function URL, deploy Cloudflare Pages, run a live Razorpay transaction, or send production WhatsApp messages without explicit owner approval. Building local review artifacts is not deployment.

## Local validation

From the repository root:

```bash
npm test --prefix backend
npm test --prefix frontend
npm run build --prefix frontend
npm audit --omit=dev --prefix backend
npm audit --omit=dev --prefix frontend
```

The backend targets Node.js 22.x. Report the local Node version if it differs.

## Review artifacts

Build Lambda package from `backend/`:

```bash
npm install --omit=dev
zip -qr ../joy-inbox-lambda-latest.zip index.js src node_modules
unzip -l ../joy-inbox-lambda-latest.zip | head -80
```

The ZIP root must contain `index.js`, `src/`, and `node_modules/`. Do not overwrite or upload the older `joy-inbox-lambda.zip`.

Build the frontend with the verified public Cognito/API variables from Cloudflare Pages. Meta app/config IDs must come from the owner; leaving them unset makes Embedded Signup unavailable in the build. The current local review build used repository example values with Meta IDs unset; those values are not live-verified and must not be treated as deployment-ready. `npm run build` only generates frontend files in ignored `frontend/dist/`; it does not deploy.

## Existing Function URL

Repository candidate: `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/`. An anonymous GET probe reached it and returned HTTP 403 `AccessDeniedException` before application routing. The endpoint responds, but this does not verify its configured auth mode, deployed Lambda version, or routes. Owner must verify the Function URL/resource policy against the browser's Cognito bearer-token flow. Do not change or recreate the URL.

## Owner-controlled live verification

After an approved non-production deployment and with actual credentials:

1. Cognito login and owner/customer role checks.
2. Read-only `/status`, `/subscription`, `/whatsapp/connection`, and `/admin/customers` calls.
3. Meta Embedded Signup, then two tenants with distinct WABA/phone IDs; verify webhook routing and message/media partition separation.
4. Razorpay test plan creation, checkout, server payment lookup/signature checks, webhook status updates, duplicate replay, and recurring charges.
5. Media upload/download/deletion and migration counts against real test objects.
6. Cloudflare callback/CORS configuration and Android FCM background/locked-screen behavior.

See [`AWS_CONFIGURATION.md`](./AWS_CONFIGURATION.md), [`ENVIRONMENT_VARIABLES.md`](./ENVIRONMENT_VARIABLES.md), and [`SECURITY_CHECKLIST.md`](./SECURITY_CHECKLIST.md). Keep source records and objects until the owner reviews migration and application checks.
