# AWS Lambda deployment

The backend entry point is `index.handler`. The existing function is `joy-inbox-api` in `ap-south-1`, with Node.js 22.x. Do not create a replacement function or Function URL. Preserve the existing URL recorded in [`../docs/AWS_CONFIGURATION.md`](../docs/AWS_CONFIGURATION.md).

## Build a package for review

From `backend/`, install runtime dependencies and create a ZIP whose root contains `index.js`, `src/`, and `node_modules/`:

```sh
npm install --omit=dev
zip -qr ../joy-inbox-lambda-latest.zip index.js src node_modules
```

The package is for review only. Upload/deploy to Lambda only after explicit owner approval. Do not overwrite the older `joy-inbox-lambda.zip` package.

The GitHub Actions workflow `.github/workflows/build-lambda-deployment.yml` builds a versioned package and runs backend tests; it does not deploy Lambda.

## Active architecture

- Cognito ID tokens authenticate API requests.
- Tenant records and FCM device registrations use DynamoDB `JoyInboxMessages`.
- Customer media is stored in S3 bucket `joy-inbox-business-media-2026`; new keys use `tenants/<cognito-sub>/messages/<chat>/<message>`.
- Tenant WhatsApp access tokens are stored in Secrets Manager as `joy-inbox/whatsapp/<cognito-sub>`.
- Firebase Admin is retained for FCM delivery and the one-time legacy Firestore/Storage migration only. Runtime media APIs do not use Firebase Storage.

Configure the existing Lambda environment from [`./.env.example`](./.env.example) and [`../docs/ENVIRONMENT_VARIABLES.md`](../docs/ENVIRONMENT_VARIABLES.md). Use the least-privilege policy proposal in [`../docs/AWS_CONFIGURATION.md`](../docs/AWS_CONFIGURATION.md). Repository values are candidates, not proof of live AWS settings.

## Existing-media preservation

The legacy migration script reads existing Firestore/Storage records and copies media to DynamoDB/S3. It does not delete source records or objects. S3 media copies use conditional creation so an existing destination object is not overwritten. Run a dry run, review counts, then apply only with owner approval and verified AWS credentials.

## Release checks

Run `npm test` from `backend/`. A generated ZIP and a successful build do not verify live Lambda settings, IAM permissions, webhook behavior, or production API reachability.
