# AWS Configuration

## Candidate resources requiring verification

| Resource | Candidate value | Verified |
|---|---|---|
| Region | `ap-south-1` | Repository only |
| Lambda | `joy-inbox-api` | Repository only |
| Function URL | `https://g3n655bvujiyduuoufhk53ahpy0mkzll.lambda-url.ap-south-1.on.aws/` | Repository only |
| DynamoDB | `JoyInboxMessages`, PK/SK | Repository only |
| S3 | `joy-inbox-business-media-2026` | Repository only |
| Cognito pool | `ap-south-1_LGKtTD04s` | Repository only |
| Cognito app client | `79jc22fi35794gtpjjis6lh3k` | Repository only |
| Cognito trigger | `joy-inbox-cognito-trigger` | Repository only |

No AWS Console or CLI access was available in this environment. Do not recreate or rename these resources.

## Lambda policy proposal

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["dynamodb:GetItem","dynamodb:PutItem","dynamodb:UpdateItem","dynamodb:DeleteItem","dynamodb:Query"],
      "Resource": "arn:aws:dynamodb:ap-south-1:*:table/JoyInboxMessages"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject","s3:GetObject","s3:DeleteObject"],
      "Resource": "arn:aws:s3:::joy-inbox-business-media-2026/*"
    },
    {
      "Effect": "Allow",
      "Action": ["secretsmanager:CreateSecret","secretsmanager:PutSecretValue","secretsmanager:GetSecretValue"],
      "Resource": "arn:aws:secretsmanager:ap-south-1:*:secret:joy-inbox/whatsapp/*"
    }
  ]
}
```

Owner action is required to attach this proposal, retain Cognito admin SDK permissions only if team invitations are used, and verify current role attachments.
