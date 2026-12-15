// Generated with: powens-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// BI-Signature is the standard (padded) base64 of a 32-byte digest: 43 characters plus "="
const SIGNATURE_FORMAT = /^[A-Za-z0-9+/]{43}=$/;
// BI-Signature-Date is a UTC ISO 8601 datetime, e.g. 2022-06-27T11:08:52.577831Z
const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?$/;

/**
 * The path Powens signs: the path of the webhook URL you registered, without the query string.
 * It comes from configuration (POWENS_WEBHOOK_URL), NOT from the incoming request: proxies,
 * tunnels and Hookdeck change the path your server sees.
 */
function signedPathFromUrl(webhookUrl) {
  try {
    return new URL(webhookUrl).pathname;
  } catch {
    return null;
  }
}

/**
 * Verify a Powens webhook sent through an auth provider of type hmac_signature.
 *
 * BI-Signature = base64(HMAC-SHA256(secret_key, "POST." + <path> + "." + <BI-Signature-Date> + "." + <raw body>))
 */
function verifyPowensSignature({ rawBody, signature, date, path, secret }) {
  // Validate the format first: Buffer.from(x, 'base64') silently drops bad characters
  if (typeof signature !== 'string' || !SIGNATURE_FORMAT.test(signature)) {
    return { valid: false, error: 'Missing or malformed BI-Signature' };
  }
  if (typeof date !== 'string' || !DATE_FORMAT.test(date)) {
    return { valid: false, error: 'Missing or malformed BI-Signature-Date' };
  }
  const expected = Buffer.from(
    crypto.createHmac('sha256', secret).update(`POST.${path}.${date}.`).update(rawBody).digest('base64')
  );
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  return { valid: true };
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown');

/**
 * The body is the event's data and does NOT name the event: Powens knows it from the webhook
 * registration. Several events share a shape (CONNECTION_SYNCED and ACCOUNTS_FETCHED both send
 * { user, connection }), so register a separate URL per event if you must tell them apart.
 * Every field is untrusted.
 */
function handleEvent(body) {
  if (isObject(body.connection) && isObject(body.user)) {
    const accounts = Array.isArray(body.connection.accounts) ? body.connection.accounts.length : 0;
    console.log(
      `Connection ${text(body.connection.id)} of user ${text(body.user.id)}: ${accounts} account(s) (CONNECTION_SYNCED / ACCOUNTS_FETCHED)`
    );
  } else if ('id_connection' in body && 'balance' in body) {
    console.log(`Bank account ${text(body.id)} of connection ${text(body.id_connection)} (ACCOUNT_* event)`);
  } else if ('id_connector' in body && 'id_user' in body) {
    console.log(`Connection ${text(body.id)} of user ${text(body.id_user)} (e.g. CONNECTION_DELETED)`);
  } else {
    console.log(`Powens webhook data with keys: ${Object.keys(body).slice(0, 10).join(', ')}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing.
// inflate: false keeps the bytes exactly as received: Powens doesn't document whether a gzipped
// body (webhooks.compression.enabled) is signed compressed or decompressed, so a request with
// Content-Encoding: gzip is refused (415) instead of being silently inflated. Keep compression off.
app.post('/webhooks/powens', express.raw({ type: '*/*', inflate: false, limit: '50mb' }), (req, res) => {
  const secret = process.env.POWENS_WEBHOOK_SECRET;
  const path = signedPathFromUrl(process.env.POWENS_WEBHOOK_URL || '');
  if (!secret || !path) {
    console.error('POWENS_WEBHOOK_SECRET and a valid POWENS_WEBHOOK_URL must be set');
    return res.status(500).send('Webhook verification not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const result = verifyPowensSignature({
    rawBody,
    signature: req.headers['bi-signature'],
    date: req.headers['bi-signature-date'],
    path,
    secret,
  });
  if (!result.valid) {
    console.error(`Powens webhook verification failed: ${result.error}`);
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

  // id_webhook_data identifies this webhook payload uniquely: use it as the idempotency key
  console.log(`Powens webhook data ${text(body.id_webhook_data)}`);
  handleEvent(body);

  // Any 2XX acknowledges the data; otherwise Powens keeps retrying
  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Powens webhook server listening on port ${port}`));
}

module.exports = { app, verifyPowensSignature, signedPathFromUrl, handleEvent };
