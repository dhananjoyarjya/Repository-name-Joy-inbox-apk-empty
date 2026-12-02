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
CORS_ORIGINS=https://joy-inbox.pages.dev,https://joy-inbox-apk-empty.pages.dev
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
RAZORPAY_KEY_ID
RAZORPAY_KEY_SECRET
RAZORPAY_WEBHOOK_SECRET
RAZORPAY_PLAN_ID_LITE_MONTHLY
RAZORPAY_PLAN_ID_STARTER_MONTHLY
RAZORPAY_PLAN_ID_GROWTH_MONTHLY
RAZORPAY_PLAN_ID_BUSINESS_MONTHLY
RAZORPAY_PLAN_ID_PRO_MONTHLY
```

`PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, and `WHATSAPP_BUSINESS_ACCOUNT_ID` are legacy platform-owner fallbacks only. Customer WhatsApp access tokens are stored by the application in tenant-specific Secrets Manager secrets. `META_EMBEDDED_SIGNUP_CONFIG_ID` is only used in the public frontend build as `VITE_META_EMBEDDED_SIGNUP_CONFIG_ID`. Firebase Admin values are needed only when FCM delivery or the one-time Firebase migration is enabled.

### Secrets Manager boundaries

- Runtime-created customer secret name: `joy-inbox/whatsapp/<tenant-sub>`.
- Secret JSON shape: `{"accessToken":"<Meta-issued token>","tokenType":"bearer","storedAt":"<ISO timestamp>"}`. The app creates/updates and reads these secrets. Never create a sample customer token or copy one between tenants.
- `META_APP_SECRET`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `WHATSAPP_VERIFY_TOKEN`, the owner fallback `WHATSAPP_ACCESS_TOKEN`, and Firebase service-account credentials are currently read from Lambda environment variables by the code. If stored in Secrets Manager, the owner must arrange secure injection into those environment variables; this source does not resolve secret ARNs at runtime.
- The frontend Meta App ID/config ID and Razorpay Key ID are public identifiers, not secrets. Razorpay plan IDs must be the merchant's actual IDs; no IDs are supplied here.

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
        "s3:DeleteObject"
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
4. Confirm Meta webhook subscription/signature configuration and Razorpay webhook secret and event subscriptions.
5. Test customer tenant routing and S3 access in an approved non-production environment before any live cutover.
