# Deployment Runbook

## Prohibited until approval

- Live Razorpay mode
- Production Lambda upload
- Cloudflare production deployment
- Meta production webhook onboarding
- Sending test WhatsApp production messages

## Backend validation

```bash
npm test --prefix backend
npm audit --omit=dev --prefix backend
```

## Frontend validation

```bash
npm install --prefix frontend
npm test --prefix frontend
npm run build --prefix frontend
npm audit --omit=dev --prefix frontend
```

## Package Lambda

```bash
cd backend
npm install --omit=dev
cd ..
zip -r joy-inbox-lambda-latest.zip backend/index.js backend/src backend/node_modules backend/package.json
```

The ZIP must remain for owner review. Do not overwrite `joy-inbox-lambda.zip` or update the live Lambda until approval.

## Smoke endpoints

Function URL: `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/`

Test only after deployment:

- `GET /status`
- `GET /subscription`
- `POST /subscription/trial`
- `GET /whatsapp/connection`
- `POST /whatsapp/embedded-signup`
- `GET /webhook`

Live webhook and payment testing require owner-controlled test credentials.
