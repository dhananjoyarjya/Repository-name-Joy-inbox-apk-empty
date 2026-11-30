# Environment Variables

Real secrets are not stored in this repository.

| Name | Location | Secret | Status | Purpose |
|---|---|---|---|---|
| `AUTH_PROVIDER=cognito` | Lambda | No | Repository verified | Select Cognito authentication |
| `AWS_REGION` | Lambda | No | Repository verified | AWS SDK region, `ap-south-1` |
| `JOY_INBOX_TABLE` | Lambda | No | Repository verified | DynamoDB table |
| `JOY_INBOX_MEDIA_BUCKET` | Lambda | No | Repository verified | S3 media bucket |
| `COGNITO_USER_POOL_ID` | Lambda | No | Candidate | Cognito verification |
| `COGNITO_APP_CLIENT_ID` | Lambda | No | Candidate | Cognito verification |
| `COGNITO_OWNER_SUB` | Lambda/Secret-free config | No | Candidate | Platform owner sub |
| `CORS_ORIGINS` | Lambda | No | Repository verified | Approved frontend origin |
| `META_APP_ID` | Lambda/Secrets Manager design | Public app ID | Missing verification | Embedded Signup |
| `META_APP_SECRET` | AWS Secrets Manager | Yes | Missing | Meta webhook/embedded exchange |
| `META_EMBEDDED_SIGNUP_CONFIG_ID` | Lambda | No | Missing; owner action | Embedded Signup configuration |
| `META_GRAPH_API_VERSION` | Lambda | No | Placeholder `v27.0` | Meta Graph version |
| `META_WEBHOOK_VERIFY_TOKEN` | Lambda/Secrets Manager | Yes | Missing | Meta subscription verification |
| `META_WEBHOOK_APP_SECRET` | AWS Secrets Manager | Yes | Missing | Meta webhook HMAC |
| `WHATSAPP_VERIFY_TOKEN` | Lambda | Yes | Legacy candidate | Webhook verification |
| `PHONE_NUMBER_ID` | Lambda | Public ID | Legacy candidate | Owner fallback only |
| `WHATSAPP_ACCESS_TOKEN` | AWS Secrets Manager | Yes | Legacy candidate | Never for customer tenants |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Lambda | Public ID | Legacy candidate | Owner template fallback |
| `RAZORPAY_KEY_ID` | Lambda public config | Public key ID | Missing | Checkout |
| `RAZORPAY_KEY_SECRET` | AWS Secrets Manager | Yes | Missing | Payment signature |
| `RAZORPAY_WEBHOOK_SECRET` | AWS Secrets Manager | Yes | Missing | Webhook HMAC |
| `RAZORPAY_PLAN_ID_*_MONTHLY` | Lambda/Secrets Manager design | Public plan ID | Missing | Owner-created monthly plans |
| `VITE_COGNITO_*` | Cloudflare Pages | Public | Repository candidates | Cognito Hosted UI |
| `VITE_API_BASE_URL` | Cloudflare Pages | Public | Repository candidate | Lambda Function URL |
