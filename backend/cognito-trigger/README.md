# Joy Inbox Cognito Trigger

This optional Lambda implements `PostConfirmation_ConfirmSignUp` and is idempotent.
It creates the initial tenant workspace record in DynamoDB. The API already performs lazy
workspace creation and a 7-day trial automatically, so this trigger is not required for
normal operation and should only be attached if you specifically want earlier workspace
creation.

## Lambda

- Runtime: Node.js 22.x
- Handler: `index.handler`
- Source package: `joy-inbox-cognito-trigger.zip`

## Environment variables

- `JOY_INBOX_TABLE`: DynamoDB table name, normally `JoyInboxMessages`
- `AWS_REGION`: normally `ap-south-1`

## IAM

Allow `dynamodb:PutItem` only on:

`arn:aws:dynamodb:ap-south-1:<account-id>:table/JoyInboxMessages`

The trigger must not receive Cognito secrets, WhatsApp tokens, Razorpay secrets or S3 credentials.

## Cognito attachment

In Cognito User Pool, User pool properties, Lambda triggers, set **Post confirmation**
to this function. Attach only `PostConfirmation_ConfirmSignUp`; do not attach a trigger
for forgot-password confirmation. AWS must approve the Lambda trigger before saving it.

## Test

```sh
npm test
./package.sh
```
