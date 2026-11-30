# AWS Configuration

## Existing resources (repository references; not live-verified)

| Resource | Repository value | Verification |
|---|---|---|
| Region | `ap-south-1` | Repository only; AWS CLI/account access unavailable in this run |
| Lambda | `joy-inbox-api` | Repository only |
| Function URL | `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/` | Anonymous GET reached the endpoint but returned HTTP 403 `AccessDeniedException` before application routing; configured auth mode and routes remain unverified. Do not create or change the URL |
| DynamoDB | `JoyInboxMessages`, string `PK` and `SK` | Repository only |
| S3 | `joy-inbox-business-media-2026` | Repository only |
| Cognito pool | `ap-south-1_LGKtTD04s` | Repository only |
| Cognito app client | `79jc22fi35794gtpjjis6lh3k` | Repository only |
| Platform-owner Cognito sub | `9113ad9a-50b1-703d-cbda-b97bfafa3eaf` | Repository default; owner must confirm live identity |

No AWS account ID, secret, Razorpay plan ID, Meta app/config ID, live bucket state, deployed Lambda settings, or current IAM attachment was available for independent verification. Do not recreate or rename these resources.

Owner action: investigate the existing Function URL's auth mode and resource policy. The frontend sends Cognito bearer tokens, not AWS SigV4-signed Function URL requests; ensure the current configuration permits the intended authenticated browser flow without weakening application authorization.

## Lambda environment variables

Set the Lambda runtime values in [`../backend/.env.example`](../backend/.env.example). These names are used by the current source:

```text
AUTH_PROVIDER=cognito
AWS_REGION=ap-south-1
JOY_INBOX_TABLE=JoyInboxMessages
JOY_INBOX_MEDIA_BUCKET=joy-inbox-business-media-2026
COGNITO_USER_POOL_ID=ap-south-1_LGKtTD04s
COGNITO_APP_CLIENT_ID=79jc22fi35794gtpjjis6lh3k
COGNITO_OWNER_SUB=9113ad9a-50b1-703d-cbda-b97bfafa3eaf
CORS_ORIGINS=https://joy-inbox-apk-empty.pages.dev
FIREBASE_PROJECT_ID=<existing Firebase project ID>
FIREBASE_CLIENT_EMAIL=<existing Firebase service-account email>
FIREBASE_PRIVATE_KEY=<existing Firebase service-account private key>
META_APP_ID=<owner-supplied Meta app ID>
META_APP_SECRET=<owner-supplied Meta app secret>
META_GRAPH_API_VERSION=<approved Meta Graph API version>
WHATSAPP_VERIFY_TOKEN=<owner-supplied webhook verify token>
GRAPH_API_VERSION=<approved Meta Graph API version>
PHONE_NUMBER_ID=<existing platform-owner WhatsApp phone number ID, if retained>
WHATSAPP_ACCESS_TOKEN=<existing platform-owner token, if retained>
WHATSAPP_BUSINESS_ACCOUNT_ID=<existing owner WABA ID, if template APIs use it>
RAZORPAY_KEY_ID=<owner-supplied Razorpay key ID>
RAZORPAY_KEY_SECRET=<owner-supplied Razorpay key secret>
RAZORPAY_WEBHOOK_SECRET=<owner-supplied Razorpay webhook secret>
RAZORPAY_PLAN_ID_LITE_MONTHLY=<owner-created Razorpay plan ID>
RAZORPAY_PLAN_ID_STARTER_MONTHLY=<owner-created Razorpay plan ID>
RAZORPAY_PLAN_ID_GROWTH_MONTHLY=<owner-created Razorpay plan ID>
RAZORPAY_PLAN_ID_BUSINESS_MONTHLY=<owner-created Razorpay plan ID>
RAZORPAY_PLAN_ID_PRO_MONTHLY=<owner-created Razorpay plan ID>
```

The placeholders above are instructions, not deployable values. Do not put `FIREBASE_STORAGE_BUCKET` in the active Lambda configuration; it is only required by the one-time legacy migration script. Firebase Admin credentials are used for FCM delivery, not application authentication, database access, or media storage.

## Secrets Manager layout

The application dynamically creates and reads one customer secret per connected WhatsApp tenant:

- Name: `joy-inbox/whatsapp/<verified Cognito sub>`
- Secret JSON: `{"accessToken":"<Meta-issued tenant token>","tokenType":"bearer","storedAt":"<ISO timestamp>"}`
- Tags: `application=joy-inbox`, `tenant=<verified Cognito sub>`
- These are customer-specific tokens; do not place a shared owner token in customer records.

The Lambda source currently reads Meta/Razorpay/Firebase/platform-owner credentials from the environment, rather than dynamically loading those static values from Secrets Manager. The owner must populate the corresponding secure Lambda environment values or separately approve a code change to add runtime secret resolution. Creating Secrets Manager entries alone will not configure the current runtime.

## Least-privilege Lambda execution-role policy

Replace `<AWS_ACCOUNT_ID>` with the actual AWS account ID after the owner verifies it. Attach only the statements required by the enabled features. Preserve existing CloudWatch Logs permissions separately.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "JoyInboxTenantRecords",
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",
        "dynamodb:Scan"
      ],
      "Resource": "arn:aws:dynamodb:ap-south-1:<AWS_ACCOUNT_ID>:table/JoyInboxMessages"
    },
    {
      "Sid": "JoyInboxBusinessMediaObjects",
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject"
      ],
      "Resource": "arn:aws:s3:::joy-inbox-business-media-2026/*"
    },
    {
      "Sid": "JoyInboxTenantWhatsAppSecrets",
      "Effect": "Allow",
      "Action": [
        "secretsmanager:CreateSecret",
        "secretsmanager:GetSecretValue",
        "secretsmanager:PutSecretValue",
        "secretsmanager:TagResource"
      ],
      "Resource": "arn:aws:secretsmanager:ap-south-1:<AWS_ACCOUNT_ID>:secret:joy-inbox/whatsapp/*"
    },
    {
      "Sid": "JoyInboxTeamInvitations",
      "Effect": "Allow",
      "Action": [
        "cognito-idp:AdminCreateUser",
        "cognito-idp:AdminDisableUser"
      ],
      "Resource": "arn:aws:cognito-idp:ap-south-1:<AWS_ACCOUNT_ID>:userpool/ap-south-1_LGKtTD04s"
    }
  ]
}
```

The Cognito statement is needed only if team invitations/deactivation remain enabled. The admin customer search uses DynamoDB `Scan`; do not remove that action unless the implementation is changed to query a dedicated index. Do not grant bucket-wide `s3:*`, table-wide `dynamodb:*`, Secrets Manager wildcard access, or Cognito user-pool administration beyond the two used actions. Confirm whether the existing logging policy or any existing feature requires additional actions before replacing role policies.

## S3 data preservation and retention

New application objects use `tenants/<cognito-sub>/messages/<chat>/<message>`. Legacy platform-owner object keys under `messages/<chat>/<message>` remain readable for migrated data. The migration script copies Firebase Storage objects into S3 with conditional creation and retains all Firebase source objects. It never deletes media. Review migration counts and sample objects before cleanup; no cleanup is included in this work.

The bucket's encryption, public-access block, lifecycle, versioning, and current contents cannot be verified here. Owner action: inspect and preserve the existing bucket configuration; apply an approved retention policy and ensure the bucket remains private. Do not empty, rename, or recreate it.

## Cloudflare Pages build variables

Configure public build values from [`../frontend/.env.example`](../frontend/.env.example), including:

```text
VITE_API_BASE_URL=https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/
VITE_COGNITO_DOMAIN=<existing Cognito Hosted UI domain>
VITE_COGNITO_APP_CLIENT_ID=<existing Cognito app client>
VITE_COGNITO_REDIRECT_URI=<deployed Cloudflare Pages origin>
VITE_COGNITO_OWNER_SUB=<platform-owner Cognito sub>
VITE_META_APP_ID=<owner-supplied Meta app ID>
VITE_META_EMBEDDED_SIGNUP_CONFIG_ID=<owner-supplied Meta configuration ID>
VITE_META_GRAPH_API_VERSION=<approved Meta Graph API version>
VITE_FIREBASE_VAPID_KEY=<existing FCM web-push public key>
```

Frontend values are public. Never put Meta app secrets, access tokens, Razorpay secrets, Firebase service-account credentials, or webhook secrets in Cloudflare build variables.
