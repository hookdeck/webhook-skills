// Generated with: infisical-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// x-infisical-signature: "t=<epoch ms>;<64 lowercase hex chars>"
const SIGNATURE_FORMAT = /^t=(\d+);([0-9a-f]{64})$/;

/**
 * Verify an Infisical webhook signature.
 *
 * The hex part is HMAC-SHA256 of the raw request body, keyed with the webhook's secret key
 * (as UTF-8). The `t=` timestamp is NOT part of the signed content; it only says when the
 * request was sent (the body carries the same value in its signed `timestamp` field).
 */
function verifyInfisicalSignature(rawBody, signatureHeader, secret) {
  // Check the exact format first: digits-only timestamp, 64 lowercase hex characters
  if (typeof signatureHeader !== 'string') return false;
  const match = SIGNATURE_FORMAT.exec(signatureHeader);
  if (!match) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('hex'));
  const received = Buffer.from(match[2]);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : 'unknown');

// Every field of the body is untrusted: read through type checks, never assume a shape
function handleEvent(body) {
  const event = body.event;
  const project = isObject(body.project) ? body.project : {};
  switch (event) {
    case 'secrets.modified':
      console.log(
        `secrets.modified: ${text(project.environment)}${typeof project.secretPath === 'string' ? ` ${project.secretPath}` : ''} changed by ${text(project.changedBy)}`
      );
      // e.g. trigger a redeploy or refresh cached secrets for that environment/path
      break;
    case 'secrets.rotation-failed':
      console.log(`secrets.rotation-failed: ${text(project.rotationName)} (${text(project.errorMessage)})`);
      break;
    case 'honey-token.triggered': {
      const honeyToken = isObject(body.honeyToken) ? body.honeyToken : {};
      console.log(`honey-token.triggered: ${text(honeyToken.name)} from ${text(honeyToken.sourceIp)}`);
      break;
    }
    case 'secrets.change-request.modified':
    case 'secrets.access-request.modified':
      console.log(`${event}: ${text(body.action)}`);
      break;
    case 'test':
      // Sent by the "Test" button on the webhook in Project Settings > Webhooks
      console.log('Infisical test webhook received');
      break;
    default:
      console.log(`Unhandled Infisical event: ${typeof event === 'string' ? event : '(none)'}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/infisical', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.INFISICAL_WEBHOOK_SECRET;
  if (!secret) {
    console.error('INFISICAL_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyInfisicalSignature(rawBody, req.headers['x-infisical-signature'], secret)) {
    // Also what you get when the webhook has no secret key: Infisical then sends no header
    console.error('Infisical webhook signature verification failed');
    return res.status(401).send('Invalid signature');
  }

  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  if (!isObject(body)) {
    return res.status(400).send('Body must be a JSON object');
  }

  handleEvent(body);

  // Infisical waits up to 30 seconds and doesn't retry: answer fast, do slow work async
  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Infisical webhook server listening on port ${port}`));
}

module.exports = { app, verifyInfisicalSignature, handleEvent };
