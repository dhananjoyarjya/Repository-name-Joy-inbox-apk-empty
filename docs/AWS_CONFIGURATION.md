# AWS Configuration

## Repository candidates, not live verification

| Resource | Candidate value | Evidence |
|---|---|---|
| Region | `ap-south-1` | Source and examples |
| Lambda | `joy-inbox-api` | Deployment docs |
| Cognito trigger Lambda | `joy-inbox-cognito-trigger` | Optional idempotent PostConfirmation package prepared; lazy API workspace creation is sufficient and the trigger is not deployed by this repository |
| Function URL | `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/` | Read-only route probes returned AWS `403 Forbidden`; live auth/resource policy is unverified |
| DynamoDB | `JoyInboxMessages`, string `PK` and `SK` | Source and migration code |
| S3 | `joy-inbox-business-media-2026` | Runtime default and docs |
| Cognito pool | `ap-south-1_LGKtTD04s` | Frontend/backend examples |
| Cognito app client | `79jc22fi35794gtpjjis6lh3k` | Frontend/backend examples |
| Platform-owner `sub` | `9113ad9a-50b1-703d-cbda-b97bfafa3eaf` | Source and examples |

No AWS CLI or approved AWS account credentials were available. Resource existence, account ownership, current Lambda configuration, role attachments, bucket policy/versioning/encryption/lifecycle, and deployed code version remain unverified. Do not recreate resources, alter the Function URL, or deploy without owner approval.

## Function URL 403 and browser access

The owner confirmed for this investigation that `joy-inbox-api` is in `ap-south-1`, its Function URL uses `AWS_IAM`, invoke mode is `BUFFERED`, and Function URL CORS is disabled. `AWS_IAM` explains the browser's `403 AccessDeniedException`: the frontend sends a Cognito `Authorization: Bearer <ID token>` header, not an AWS Signature Version 4 (`AWS4-HMAC-SHA256`) request. Cognito JWTs do not authorize Lambda Function URL IAM access. Do not put AWS access keys in the browser or add SigV4 signing with long-lived credentials.

The Function URL `BUFFERED` invoke mode is unrelated to authorization and does not need to change.

### Recommended production design

Put an API Gateway **HTTP API** in front of this Lambda and have Cloudflare Pages call the API Gateway URL. Configure a JWT authorizer using the Cognito User Pool issuer and app-client audience. Apply it to the `$default` route so all application API paths require Cognito; add exact public routes for `GET /webhook`, `POST /webhook`, and `POST /razorpay/webhook` without a JWT authorizer. The Lambda already verifies Cognito ID tokens on protected handlers, verifies Meta webhook signatures and the Meta verification token, and verifies Razorpay webhook HMAC signatures; retain those checks as defense in depth. Configure API Gateway CORS, restrict Lambda invoke permission to API Gateway, and remove the public Function URL after cutover. This avoids making the Lambda URL directly public and avoids exposing AWS IAM credentials to browsers.

HTTP API JWT authorizer values:

```text
Issuer: https://cognito-idp.ap-south-1.amazonaws.com/ap-south-1_LGKtTD04s
Audience: 79jc22fi35794gtpjjis6lh3k
Identity source: $request.header.Authorization
```

Source-level route tests confirm the frontend supplies a Cognito bearer token, the protected backend routes reject missing/invalid tokens, and the protected API invokes Cognito JWT verification. Meta and Razorpay webhooks remain unauthenticated at the gateway but require their independent provider verification in the Lambda. These tests are not evidence of the currently deployed Lambda settings.

#### Non-destructive CloudFormation deployment

The repository includes [`infra/api-gateway-http-api.yaml`](../infra/api-gateway-http-api.yaml). It creates a separate HTTP API, Cognito JWT authorizer, Lambda integration, routes, `$default` stage, and an API-scoped Lambda invoke permission. It does **not** create, replace, or update the Lambda function, Function URL, Cognito pool, DynamoDB table, S3 bucket, or their settings.

After confirming the actual AWS account, region, Lambda ARN, and Pages origin:

1. In **AWS Console → CloudFormation → Stacks → Create stack → With new resources (standard)**, upload `infra/api-gateway-http-api.yaml`.
2. Set stack name `joy-inbox-api-gateway` (or another unused name). Set `ExistingLambdaArn` to the ARN copied from **Lambda → Functions → joy-inbox-api → Configuration → Function ARN**. Confirm the Cognito pool ID and app-client ID against Cognito; set `CloudflarePagesOrigin` to the exact production origin, with no path or trailing slash.
3. Review the change set. It must create only the API Gateway API, authorizer, integration, routes, stage, and Lambda permission listed in the template. Stop if AWS proposes a Lambda, Function URL, Cognito, DynamoDB, or S3 replacement or modification.
4. Create the stack only with owner approval. Copy `ApiBaseUrl` from the CloudFormation outputs. Set Cloudflare Production `VITE_API_BASE_URL` to that value, including the final `/`.
5. Test the API Gateway URL before changing/removing the existing Function URL. Confirm protected routes reject missing/invalid JWTs, signed-in API calls work, webhook signatures are still enforced, and CORS is exact.
6. Only after owner approval and successful smoke tests, remove the Function URL to prevent a bypass path. Do not change it to `NONE`.

Console equivalent: **API Gateway → Create API → HTTP API**; add a Lambda integration for the existing function, a JWT authorizer using the issuer/audience above, `$default` with JWT authorization, and the three explicit webhook routes with no authorizer. Configure CORS below and deploy a `$default` stage. Lambda must have an invoke permission scoped to that API. Prefer the template to avoid route drift.

#### Exact CORS

Confirm the live hostname in **Cloudflare Dashboard → Workers & Pages → Pages → [production project] → Custom domains** before applying. The repository hostname below is a candidate, not independently verified as the current production origin.

| HTTP API CORS setting | Exact value |
|---|---|
| Allowed origins | `https://repository-name-joy-inbox-apk-empty.pages.dev` (replace only if Cloudflare confirms a different exact production origin) |
| Allowed methods | `GET`, `POST`, `DELETE`, `OPTIONS` |
| Allowed headers | `Authorization`, `Content-Type` |
| Exposed headers | None |
| Allow credentials | `false` |
| Max age | `600` seconds |

No cookies are used for API authentication. Do not allow `*`. Keep Lambda `CORS_ORIGINS` set to the same origin. API Gateway handles browser preflight; CORS does not authenticate users.

#### Cognito "Login pages unavailable" / `invalid_request`

Read-only browser probes of the candidate Cognito domain redirected to `error=invalid_request`; the generic response does not establish whether the domain, app client, callback URL, branding, or OAuth settings are wrong. Do not change Cognito settings based only on that response.

In **AWS Console → Amazon Cognito → User pools → `ap-south-1_LGKtTD04s`**:

1. Open **App integration → Domain**. Confirm the pool has an active Cognito domain and its domain status is available. If Cognito requires a managed-login/hosted-UI branding style, configure the intended style for the existing app client; do not create a replacement pool or client.
2. Open **App integration → App clients → `79jc22fi35794gtpjjis6lh3k` → Login pages / Hosted UI**. Confirm the app client is attached to the domain/branding and has the authorization-code OAuth flow enabled. Keep the browser client public (no client secret) and use PKCE.
3. Add the exact deployed Cloudflare origin URL to both **Allowed callback URLs** and **Allowed sign-out URLs**. The app expects the origin only, e.g. `https://repository-name-joy-inbox-apk-empty.pages.dev` (no trailing slash or route). Ensure the frontend `VITE_COGNITO_REDIRECT_URI` exactly matches.
4. Enable OAuth scopes `openid`, `email`, and `phone`; keep the implicit grant disabled. Confirm the user pool's self sign-up/email verification/password policies match the intended customer onboarding.
5. Save, wait for Cognito propagation, then test sign-in and sign-up from the deployed origin. Capture the full Cognito error code and request ID from browser developer tools if it still fails; do not expose tokens or secrets.

These are verification steps, not a claim that the live Cognito configuration has been fixed. The same candidate domain and app-client values appear in the repository, but AWS access was unavailable for inspection.

### Direct Function URL fallback (less preferred)

If Cloudflare must call the Lambda Function URL directly, its browser requests cannot work with `AWS_IAM` unless a trusted server signs them. The direct-browser fallback is Function URL auth type `NONE`, which makes the URL publicly invokable at the AWS front door. Use this only after deploying and verifying `AUTH_PROVIDER=cognito`, Cognito User Pool/App Client environment variables, every application route's Cognito checks, and both webhook protections. The current backend route tests exercise all application routes without credentials and reject unsigned provider webhook requests, but local tests do not prove which code or environment is deployed in AWS. A `NONE` URL exposes the Lambda invocation surface and can incur public invocation costs; API Gateway with a JWT authorizer is preferred.

For the less-preferred direct Function URL fallback, the Function URL CORS fields use the same exact origin/method/header values above (confirm the production hostname first):

| CORS setting | Value |
|---|---|
| Allowed origin | `https://repository-name-joy-inbox-apk-empty.pages.dev` |
| Allowed methods | `GET`, `POST`, `DELETE`, `OPTIONS` |
| Allowed headers | `Authorization`, `Content-Type` |
| Exposed headers | None |
| Allow credentials | Off |
| Max age | `600` seconds |

Do not use `*` for the allowed origin. The application does not use cookies for API authentication. Keep the Lambda `CORS_ORIGINS` environment variable set to the same exact origin; it controls application response headers but cannot override a Function URL's `AWS_IAM` authorization.

### AWS Console steps for the direct Function URL fallback (not recommended)

Only an authorized AWS operator should do these steps after the route/authentication checks above:

1. Open **AWS Console → Lambda → Functions → `joy-inbox-api`** and confirm region **Asia Pacific (Mumbai) `ap-south-1`**.
2. Open **Configuration → Environment variables → Edit**. Confirm `AUTH_PROVIDER=cognito`, `AWS_REGION=ap-south-1`, the correct `COGNITO_USER_POOL_ID`, `COGNITO_APP_CLIENT_ID`, and `COGNITO_OWNER_SUB`, and set `CORS_ORIGINS` to the exact Pages origin above. Save and deploy only the reviewed Lambda artifact; do not use placeholder provider secrets.
3. Open **Configuration → Function URL → Edit**. Change **Auth type** from `AWS_IAM` to `NONE` only if using the direct-browser fallback. Review the public invoke permission Lambda adds. Do not change **Invoke mode**; leave it `BUFFERED`.
4. In that Function URL's CORS configuration, set the exact table values above and save. This config handles browser CORS; it is not an authentication control.
5. In **Cloudflare Dashboard → Workers & Pages → your Pages project → Settings → Environment variables**, set Production `VITE_API_BASE_URL` to the Function URL (or API Gateway invoke URL for the recommended design). Rebuild and deploy the frontend.
6. Smoke-test from the deployed site: a protected route without a token must return `401`; a valid signed-in Cognito session must reach a protected API route; Meta/Razorpay invalid signatures must be rejected; the browser preflight must return the exact `Access-Control-Allow-Origin` and allowed headers. Test provider webhook delivery and application reads/writes only with approved test accounts. Do not claim completion until these live tests pass.

## Lambda environment

Set the repository values above only after the owner confirms they match the live account. The application reads:

```text
AUTH_PROVIDER=cognito
AWS_REGION=ap-south-1
JOY_INBOX_TABLE=JoyInboxMessages
JOY_INBOX_MEDIA_BUCKET=joy-inbox-business-media-2026
COGNITO_USER_POOL_ID=ap-south-1_LGKtTD04s
COGNITO_APP_CLIENT_ID=79jc22fi35794gtpjjis6lh3k
COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf
CORS_ORIGINS=https://repository-name-joy-inbox-apk-empty.pages.dev
```

Provider values must be supplied by the owner; do not use the placeholders in `.env.example`:

```text
META_APP_ID
META_APP_SECRET
META_GRAPH_API_VERSION
WHATSAPP_VERIFY_TOKEN
PHONE_NUMBER_ID
WHATSAPP_ACCESS_TOKEN
WHATSAPP_BUSINESS_ACCOUNT_ID
GRAPH_API_VERSION
RAZORPAY_SECRET_ID=joy-inbox/razorpay/test
RAZORPAY_MODE=test
RAZORPAY_LIVE_ENABLED=false
```

`PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, and `WHATSAPP_BUSINESS_ACCOUNT_ID` are legacy platform-owner fallbacks only. Customer WhatsApp access tokens are stored by the application in tenant-specific Secrets Manager secrets. `META_EMBEDDED_SIGNUP_CONFIG_ID` is only used in the public frontend build as `VITE_META_EMBEDDED_SIGNUP_CONFIG_ID`. Firebase Admin values are needed only when FCM delivery or the one-time Firebase migration is enabled.

### Secrets Manager boundaries

- Runtime-created customer secret name: `joy-inbox/whatsapp/<tenant-sub>`.
- Secret JSON shape: `{"accessToken":"<Meta-issued token>","tokenType":"bearer","storedAt":"<ISO timestamp>"}`. The app creates/updates and reads these secrets. Never create a sample customer token or copy one between tenants.
- Razorpay platform configuration is loaded at runtime from the JSON secret `joy-inbox/razorpay/test` by `RAZORPAY_SECRET_ID`. Store the mode, test Key ID, Key Secret, webhook secret, and the five merchant-created test subscription plan IDs there; the exact schema and console procedure are in `docs/ENVIRONMENT_VARIABLES.md`. Lambda needs only `secretsmanager:GetSecretValue` on that secret's ARN. Do not put these credentials in frontend variables, GitHub variables, or committed env files.
- The frontend Meta App ID/config ID and Razorpay Key ID are public identifiers, not secrets. Razorpay plan IDs must be the merchant's actual IDs; none are supplied here.
- `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, the owner fallback `WHATSAPP_ACCESS_TOKEN`, and Firebase service-account credentials still use backend-only Lambda configuration in this source. They are not read from Secrets Manager by this change.

## Retention and deletion

New message, chat, note, and deleted-chat DynamoDB records receive a numeric `expiresAtEpoch` using the active entitlement/subscription retention tier (90/180/365 days). New S3 media is tagged `retention-days=90|180|365`. The code does not enable DynamoDB TTL or S3 lifecycle rules; deletion is not active until the owner configures both in the existing AWS resources.

Before any lifecycle change, verify the bucket, account, encryption, versioning, backups, legal holds, and retention obligations. In **DynamoDB → Tables → JoyInboxMessages → Additional settings → Time to Live**, enable TTL on attribute `expiresAtEpoch`. DynamoDB TTL deletion is asynchronous and may take days after expiry.

Review current S3 inventory and then create three rules in **S3 → joy-inbox-business-media-2026 → Management → Lifecycle rules**, each scoped by object tag:

| Rule filter | Expiration |
|---|---:|
| `retention-days` = `90` | 90 days after object creation |
| `retention-days` = `180` | 180 days after object creation |
| `retention-days` = `365` | 365 days after object creation |

If bucket versioning is enabled, separately choose an approved noncurrent-version expiration and delete-marker policy; current-object expiration alone does not remove older versions. Lifecycle age is measured from S3 object age, while DynamoDB TTL is based on the record timestamp, so S3 media can persist longer than its message record. Do not configure any bucket-wide unfiltered expiration.

The backfill is dry-run by default:

```bash
cd backend
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages JOY_INBOX_MEDIA_BUCKET=joy-inbox-business-media-2026 node scripts/backfill-retention.js
```

Review the dry-run counts before running with `--apply`. Apply only after explicit owner approval, in the verified AWS account. It adds missing TTL attributes and merges the `retention-days` tag without deleting data; DynamoDB TTL and S3 lifecycle may later delete expired data, so treat enabling those AWS controls as destructive.

## Least-privilege Lambda execution policy proposal

Replace `<ACCOUNT_ID>` with the live account ID after owner verification. Attach only the statements for enabled features; preserve required CloudWatch Logs permissions. This is a proposal, not an attached or verified policy.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "JoyInboxTable",
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",
        "dynamodb:Scan"
      ],
      "Resource": "arn:aws:dynamodb:ap-south-1:<ACCOUNT_ID>:table/JoyInboxMessages"
    },
    {
      "Sid": "JoyInboxMediaObjects",
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject",
        "s3:GetObjectTagging",
        "s3:PutObjectTagging"
      ],
      "Resource": "arn:aws:s3:::joy-inbox-business-media-2026/*"
    },
    {
      "Sid": "CreateTenantWhatsAppSecrets",
      "Effect": "Allow",
      "Action": "secretsmanager:CreateSecret",
      "Resource": "*",
      "Condition": {
        "StringLike": {
          "secretsmanager:Name": "joy-inbox/whatsapp/*"
        }
      }
    },
    {
      "Sid": "ManageTenantWhatsAppSecrets",
      "Effect": "Allow",
      "Action": [
        "secretsmanager:GetSecretValue",
        "secretsmanager:PutSecretValue"
      ],
      "Resource": "arn:aws:secretsmanager:ap-south-1:<ACCOUNT_ID>:secret:joy-inbox/whatsapp/*"
    },
    {
      "Sid": "ReadRazorpayTestConfiguration",
      "Effect": "Allow",
      "Action": "secretsmanager:GetSecretValue",
      "Resource": "arn:aws:secretsmanager:ap-south-1:<ACCOUNT_ID>:secret:joy-inbox/razorpay/test-*"
    },
    {
      "Sid": "ManageWorkspaceTeamUsers",
      "Effect": "Allow",
      "Action": [
        "cognito-idp:AdminCreateUser",
        "cognito-idp:AdminDisableUser"
      ],
      "Resource": "arn:aws:cognito-idp:ap-south-1:<ACCOUNT_ID>:userpool/ap-south-1_LGKtTD04s"
    }
  ]
}
```

`dynamodb:Scan` is required by the platform-owner customer search; do not omit it while that feature is enabled. S3 `GetObject` authorizes both object reads and `HeadObject`; `PutObject` plus `GetObject` also supports same-bucket `CopyObject` during migration. The long-term Lambda role does not need migration-only Firebase access. If the bucket uses a customer-managed KMS key, separately grant only the required key actions on that key after confirming its ARN.

For FCM, the frontend build uses public `VITE_FIREBASE_*` configuration in `frontend/.env.example`. The backend Lambda must separately receive `FIREBASE_PROJECT_ID=project-5855e90b-5388-411f-a7c` and either `FIREBASE_CLIENT_EMAIL` plus `FIREBASE_PRIVATE_KEY`, or `FIREBASE_SERVICE_ACCOUNT`, using credentials from that Firebase project. An AWS operator must configure these backend-only credentials through Lambda environment variables or Secrets Manager; the repository does not contain them or change AWS resources.

## Separate owner actions

1. Confirm the candidate resource IDs, account ID, Function URL and Cognito owner `sub` in AWS.
2. Inspect the live execution role, resource policies, public-access block, bucket encryption/versioning/lifecycle, and DynamoDB key schema before applying any policy.
3. Configure provider secrets and values through the owner's approved secure process; provide the real Meta App ID, Embedded Signup configuration ID, supported Graph API version, Razorpay test credentials and merchant-created monthly plan IDs.
4. Confirm Meta webhook subscription/signature configuration and Razorpay test credentials, plans, webhook secret and event subscriptions.
5. Review and approve retention settings and backfill before enabling TTL or S3 lifecycle expiration.
6. Test customer tenant routing and S3 access in an approved non-production environment before any live cutover.
