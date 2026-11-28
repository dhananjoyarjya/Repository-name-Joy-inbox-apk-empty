# AWS-only data migration (staged)

## Existing table contract
The deployed table identified in the project notes is `JoyInboxMessages`, with string partition key `PK` and string sort key `SK`. This migration keeps that key contract and does not create or modify AWS resources.

## Initial single-table key design
- Chat metadata: `PK=CHAT#<phone>`, `SK=META`
- Messages: `PK=CHAT#<phone>`, `SK=MESSAGE#<ISO-8601 timestamp>#<WhatsApp message ID>`
- Message history is queried by partition key and the `MESSAGE#` sort-key prefix, newest first.
- Message items retain application fields such as direction, type, text, status, media object key, reply metadata, and timestamps.

## Code added in this phase
`src/dynamodb.js` supplies AWS SDK v3 document-client operations for chat metadata and message records. It uses the Lambda execution role and the existing table name; it does not embed AWS access keys.

## Important migration boundary
The current API handlers and webhook still contain Firestore calls. This adapter is not yet wired into those handlers. Do not remove Firebase packages, Firebase auth, or Firestore rules until the remaining API and frontend paths have been migrated and tested. Do not switch production traffic yet.

## Remaining work
1. Migrate webhook transactions, message status updates, greeting settings, contacts, and deleted-chat tombstones to DynamoDB.
2. Migrate send-request idempotency and reply-context lookup to DynamoDB.
3. Migrate all API reads/writes and chat/message state operations.
4. Replace Firebase ID-token verification with Cognito JWT verification.
5. Replace frontend Firebase Auth and Firestore listeners with authenticated AWS API calls.
6. Replace FCM with an agreed AWS push channel and migrate device registration.
7. Add retention/TTL policy only after the required retention period is confirmed.
8. Run unit/integration tests against a non-production table and S3 bucket, then deploy through a reviewed release.

## Deployment prerequisites
The Lambda execution role must have least-privilege `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query`, and `TransactWriteItems` access to the configured table. The table must have string `PK` and `SK` keys. No AWS account resources are changed by this source-code commit.
