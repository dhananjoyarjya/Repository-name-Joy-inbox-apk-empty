"use strict";

const {
  GetSecretValueCommand,
  SecretsManagerClient
} = require("@aws-sdk/client-secrets-manager");

let client;

function getClient() {
  if (!client) {
    client = new SecretsManagerClient({
      region: process.env.AWS_REGION || "ap-south-1"
    });
  }
  return client;
}

async function getRazorpaySecret(secretId) {
  if (typeof secretId !== "string" || !secretId.trim()) {
    throw new TypeError("A Razorpay Secrets Manager secret ID is required.");
  }

  let result;
  try {
    result = await getClient().send(new GetSecretValueCommand({ SecretId: secretId.trim() }));
  } catch (cause) {
    const error = new Error("Razorpay configuration could not be loaded from AWS Secrets Manager.");
    error.statusCode = 503;
    error.code = "RAZORPAY_NOT_CONFIGURED";
    error.cause = cause;
    throw error;
  }

  if (typeof result.SecretString !== "string" || !result.SecretString) {
    throw Object.assign(new Error("Razorpay Secrets Manager entry must contain a JSON SecretString."), {
      statusCode: 503,
      code: "RAZORPAY_NOT_CONFIGURED"
    });
  }

  try {
    const parsed = JSON.parse(result.SecretString);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new TypeError("Secret value must be a JSON object.");
    }
    return parsed;
  } catch (cause) {
    const error = new Error("Razorpay Secrets Manager entry is not valid JSON.");
    error.statusCode = 503;
    error.code = "RAZORPAY_NOT_CONFIGURED";
    error.cause = cause;
    throw error;
  }
}

module.exports = { getRazorpaySecret };
