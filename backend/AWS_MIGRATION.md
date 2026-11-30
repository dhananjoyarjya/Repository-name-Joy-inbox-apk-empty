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
The inbound WhatsApp webhook now writes incoming message records, chat metadata/unread counts, contact updates, greeting settings/state, and delivery-status changes through the DynamoDB adapter. The chat-state, message-pin, message-delete, chat-delete, greeting-settings, media-retrieval, outgoing text-send, and outgoing media-send API paths now use DynamoDB/S3 adapters. The text-send and media-send reply-context lookup now use DynamoDB. Cognito authentication now verifies access JWTs and resolves explicit JoyInboxOwners/JoyInboxCustomers groups (or the configured owner subject). Existing business API routes remain owner-only; customer routes must not be enabled until tenant/workspace-scoped data access is implemented. The FCM token/notification paths still depend on Firebase. Do not remove Firebase packages, Firebase auth, or Firestore rules until the remaining API and frontend paths have been migrated and tested. Do not switch production traffic yet.

## Remaining work
1. Complete deleted-chat tombstone administration and migrate remaining chat/message API reads and writes to DynamoDB.
2. Verify send-request idempotency and DynamoDB reply-context lookup against integration tests.
3. Audit and migrate any remaining Firestore-backed API paths.
4. Configure Cognito user pool/app client, create the JoyInboxOwners and JoyInboxCustomers groups, add only the trusted administrator to JoyInboxOwners, and set `COGNITO_USER_POOL_ID`, `COGNITO_APP_CLIENT_ID`, and `COGNITO_OWNER_SUB` on Lambda. Do not grant customer group membership until customer signup is linked to a server-side workspace provisioning flow.
5. Replace frontend Firebase Auth and Firestore listeners with authenticated AWS API calls.
6. Replace FCM with an agreed AWS push channel and migrate device registration.
7. Add retention/TTL policy only after the required retention period is confirmed.
8. Run unit/integration tests against a non-production table and S3 bucket, then deploy through a reviewed release.

## Customer workspace provisioning foundation
`src/workspaces.js` implements deterministic, idempotent workspace and membership records in the existing `JoyInboxMessages` table. It exports a Cognito Post Confirmation handler for `PostConfirmation_ConfirmSignUp`; attach it as the User Pool Post confirmation trigger only after the Lambda execution role has DynamoDB `GetItem`, `TransactWriteItems`, and `PutItem` permissions. The trigger creates one `WORKSPACE#<id>/PROFILE` record and one `USER#<sub>/WORKSPACE#<id>` membership record per confirmed customer. This is a provisioning foundation only: the `GET /me/workspace` endpoint resolves only the authenticated customer's own membership/profile. Other customer-facing API routes must still enforce workspace membership on every request, and Cognito customers must be assigned to `JoyInboxCustomers` through a trusted admin-controlled process before the API will authorize them. `src/cognito-trigger.js` is the Lambda handler entry point to attach to the Cognito Post confirmation trigger.

## Workspace isolation integration (development branch)

The development branch `workspace-isolation-integration` now connects the existing workspace data foundation to:
- Workspace-partitioned inbound message and chat-index writes for WhatsApp numbers registered in `WHATSAPP_NUMBER#<phone_number_id>/PROFILE`.
- Workspace-scoped delivery-status updates.
- Authenticated customer read APIs: `GET /customer/chats` and `GET /customer/messages?chatId=<phone>`. Both require a valid Cognito customer role and a provisioned active workspace; message reads first verify that the chat exists in that same workspace.
- Pagination cursors are validated against the expected workspace partition key and item prefix.

Webhook compatibility boundary:
- Events with a Meta `metadata.phone_number_id` must resolve to an active registry record. Unknown or disabled numbers fail closed and are not written to the legacy owner-wide chat partition.
- Older webhook payloads without a phone-number ID continue through the legacy owner path for compatibility.
- Tenant webhook messages currently retain WhatsApp media IDs/metadata only. Per-tenant Secrets Manager token retrieval, media download to private S3, per-tenant outbound sends, greetings, push notifications, and the owner dashboard's tenant-aware view are not yet integrated.
- Existing owner-only chat APIs remain on the owner partition. Do not treat the customer read APIs as a complete multi-tenant product release until the frontend is wired to them and the remaining tenant features are completed.

## Tenant WhatsApp credential foundation (development branch)

`src/secrets.js` now reads per-number credentials from the Secrets Manager ARN stored in the WhatsApp number registry. The expected secret value is JSON with `accessToken` and `phoneNumberId` fields; the phone number ID must match the registry record. Secret values are never returned by an API response. `src/whatsapp.js` accepts an explicit credentials object for text, media, and connection checks while retaining the legacy environment-variable path for the owner integration.

This is a credential-loading foundation, not a completed customer send flow. Customer-authorized outbound routing, registry lookup by workspace, tenant-aware media upload/download, S3 key isolation, and owner dashboard integration remain pending. Before enabling it in Lambda, grant the execution role `secretsmanager:GetSecretValue` only for the intended Joy Inbox secret ARN pattern and verify the secret JSON shape in a non-production environment.

## Workspace customer text-send API (development branch)

The authenticated `POST /customer/send` route resolves the caller's provisioned workspace, loads the requested active WhatsApp number from the registry, rejects numbers assigned to another workspace, retrieves the number's access token from Secrets Manager, and sends text using those tenant credentials. The outbound text is persisted under that workspace's chat/message partition and chat index. The route accepts a UUID `clientMessageId` for client correlation.

This endpoint is a first text-only integration step, not a production-ready send pipeline. Workspace-scoped idempotency/duplicate-send protection, rate limiting, template messages, media sends, dashboard UI wiring, and end-to-end Meta sandbox tests must be completed before production use. The route requires an active registry record whose `workspaceId` matches the authenticated Cognito user's workspace and whose `credentialSecretArn` points to a JSON secret with `accessToken` and `phoneNumberId` fields.

## Workspace send deduplication and tenant media key isolation

The workspace chat store now supports send-request claims under the workspace/chat partition using a client UUID and SHA-256 payload hash. Reuse of a client ID with a different payload is rejected; completed requests return the prior WhatsApp message ID and in-flight requests return a pending response. This protects the customer text-send endpoint from ordinary client retries without sharing idempotency records between tenants.

The S3 media helper accepts an optional validated workspace ID and writes tenant media under `workspaces/{workspaceId}/messages/{chatId}/{messageId}`. Existing owner media continues using `messages/{chatId}/{messageId}`. Delete and signed-URL helpers recognize both key layouts. The current incoming webhook media downloader and customer media-send route have not yet been converted to pass tenant credentials/workspace IDs; this change establishes isolated key layout only and is not a complete tenant media workflow.

## Deployment prerequisites
The Lambda execution role must have least-privilege `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query`, and `TransactWriteItems` access to the configured table. The table must have string `PK` and `SK` keys. No AWS account resources are changed by this source-code commit.


## Existing WhatsApp number index backfill

The development branch includes `scripts/backfill-whatsapp-number-index.js` to create the workspace lookup items for existing `WHATSAPP_NUMBER` registry records. It scans the configured DynamoDB table and validates each source record's Meta phone number ID, workspace ID, and status. It never copies the Secrets Manager ARN or access token into the index item, never overwrites an existing key, and stops on a conflicting index record.

Run from the `backend` directory with AWS credentials for the intended account/region:
```sh
node scripts/backfill-whatsapp-number-index.js
```
This is dry-run only. Review the reported table, region, scanned count, and eligible count before enabling writes:
```sh
node scripts/backfill-whatsapp-number-index.js --apply
```
The apply run requires least-privilege DynamoDB `Scan`, `PutItem`, and `GetItem` permissions on the configured table. Do not run it against production until the dry-run output is reviewed and the table/account/region are confirmed. The script has not been run against AWS by this repository change; no live records have been modified.


## Meta WhatsApp Embedded Signup backend (development branch)

The customer endpoint `POST /customer/whatsapp/connect` requires a Cognito-authenticated `JoyInboxCustomers` user with an active workspace. The frontend must complete the Meta Facebook Login for Business / WhatsApp Embedded Signup v4 flow and immediately POST the one-time authorization `code`, `wabaId`, and `phoneNumberId` to this endpoint. The backend exchanges the code server-to-server, verifies that the selected phone number belongs to the returned WABA, stores the customer access token in AWS Secrets Manager, and transactionally registers the number and workspace index. The API response contains IDs and display metadata only; it never returns the token.

Required Lambda configuration:
- `META_APP_ID`: numeric Meta app ID (not secret).
- `META_APP_SECRET_ARN`: full ARN of a Secrets Manager secret whose SecretString is either the raw Meta app secret or JSON `{"appSecret":"..."}`.
- `GRAPH_API_VERSION`: currently set to `v26.0` in the example environment; confirm supported version before release.
- `DYNAMODB_TABLE`: existing workspace/number registry table.

Required execution-role permissions:
- `secretsmanager:GetSecretValue` for the single Meta app-secret ARN and the Joy Inbox customer WhatsApp secret name pattern.
- `secretsmanager:CreateSecret` for `joy-inbox/customers/*/whatsapp/*`.
- `dynamodb:TransactWriteItems` for the configured JoyInboxMessages table.
Do not grant broad Secrets Manager access. Add resource-level restrictions for the exact app-secret ARN and customer secret name pattern. The backend code does not create or change IAM policies or AWS resources.

Important: Meta Embedded Signup v2/v3 retirement was announced for October 15, 2026. Use a v4 Facebook Login for Business configuration in Meta App Dashboard. Before production, complete Meta business verification, App Review/Advanced Access for required permissions, HTTPS domain allowlisting, configure the Meta App webhook callback and subscribe to the `messages` and required status fields, and run a real test onboarding. After authorization, the backend now calls `POST /{waba-id}/subscribed_apps` with the customer token and fails closed if Meta rejects the subscription. The customer-facing v4 signup page is present at `/connect-whatsapp`; it requires the public frontend App ID and Embedded Signup Configuration ID. Webhook subscription will only deliver events after the Meta App Dashboard webhook callback URL, verify token, and subscribed fields are configured. Do not treat source code or a successful CI build as proof of a live Meta connection.
