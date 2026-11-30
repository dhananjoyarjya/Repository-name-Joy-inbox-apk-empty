# Joy Inbox AWS cutover and owner checklist

The application source uses AWS for authentication, application records, tenant media, and server APIs. This checklist describes the repository configuration; it does not prove that the live account matches it. No production deployment or AWS resource change is authorized by this document.

## Existing resources to verify; do not recreate or rename

- Region: `ap-south-1`
- Lambda: `joy-inbox-api`
- Existing Function URL: `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/`
- DynamoDB table: `JoyInboxMessages`, string partition/sort keys `PK` and `SK`
- S3 bucket: `joy-inbox-business-media-2026`
- Cognito pool/client: `ap-south-1_LGKtTD04s` / `79jc22fi35794gtpjjis6lh3k`

These are source/repository candidates only. Owner must verify the live AWS account, region, resource state, role policy, owner Cognito subject, and Function URL. Preserve the Function URL.

## Active application architecture

- Cognito Hosted UI Authorization Code + PKCE signs in customers.
- Verified Cognito `sub` is the tenant ID; DynamoDB records are partitioned by `OWNER#<sub>`.
- New media uses S3 `tenants/<sub>/messages/<chat>/<message>` and authenticated five-minute signed URLs.
- Customer WhatsApp access tokens are stored in Secrets Manager at `joy-inbox/whatsapp/<sub>`.
- Firebase Admin/FCM remains for notifications. Firestore and Firebase Storage are only legacy migration sources; they are not the active application database or media store.
- The legacy media migration is copy-only. It retains Firestore/Firebase Storage source data and conditionally creates S3 objects so an existing destination object is not overwritten.

Review the exact Lambda variables and least-privilege policy in [`../docs/AWS_CONFIGURATION.md`](../docs/AWS_CONFIGURATION.md) and [`../docs/ENVIRONMENT_VARIABLES.md`](../docs/ENVIRONMENT_VARIABLES.md).

## Existing-data migration

The scripts are one-time copy tools. Dry-run first; review the reported counts and verify source credentials/bucket and destination before applying. Do not remove any source table partition, Firestore document, Firebase Storage object, or existing S3 object.

```bash
cd backend

# Copy legacy DynamoDB owner records to the current Cognito owner partition.
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=<verified-owner-sub> npm run migrate-owner-data
# Apply only after the owner reviews the dry-run counts:
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=<verified-owner-sub> npm run migrate-owner-data -- --apply

# Import legacy Firestore records and copy legacy Firebase Storage objects to S3.
# Set FIREBASE_STORAGE_BUCKET to the actual existing source bucket.
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=<verified-owner-sub> FIREBASE_STORAGE_BUCKET=<existing-source-bucket> npm run migrate-firestore-data
# Apply only after review and owner approval:
AWS_REGION=ap-south-1 JOY_INBOX_TABLE=JoyInboxMessages COGNITO_OWNER_SUB=<verified-owner-sub> FIREBASE_STORAGE_BUCKET=<existing-source-bucket> npm run migrate-firestore-data -- --apply
```

The Firestore migration needs existing Firebase Admin credentials plus DynamoDB and S3 permissions. It copies S3 objects only when the destination key does not exist. Keep all source data until owner-reviewed application checks pass.

## Cognito and Cloudflare Pages

The current Cognito client source defaults are in `frontend/.env.example`. The owner must verify the Hosted UI domain, client ID, callback/sign-out origins, and platform owner `sub`. Cloudflare build variables must include `VITE_API_BASE_URL` pointing to the existing Function URL, the Cognito values, `VITE_COGNITO_OWNER_SUB`, and existing Firebase Messaging config.

Meta customer onboarding requires the actual Meta app ID, app secret, Embedded Signup configuration ID, Graph API version, and a valid approved app configuration. Set public app/config IDs in Cloudflare; keep `META_APP_SECRET` on Lambda. Never substitute placeholder IDs.

## Razorpay

Only test mode should be configured until merchant activation and owner approval. The owner must supply `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and actual Razorpay monthly plan IDs for all configured plans. Configure the Razorpay webhook to the existing Function URL plus `/razorpay/webhook`; use the same test webhook secret on Lambda. Test Checkout and signed webhook delivery only in an owner-controlled test account.

## Routes and release

The current handler contains `/webhook`, `/status`, `/subscription`, `/subscription/trial`, `/subscription/razorpay`, `/subscription/razorpay/verify`, `/subscription/razorpay/cancel`, `/razorpay/webhook`, `/whatsapp/connection`, `/whatsapp/embedded-signup`, and `/admin/customers` plus admin grant/revoke routes. Source presence is not live route verification.

The Lambda ZIP and Cloudflare Pages build can be prepared for review. Do not upload the Lambda ZIP, change the Function URL, deploy Cloudflare, run a live payment, or send production WhatsApp messages without explicit owner approval.
