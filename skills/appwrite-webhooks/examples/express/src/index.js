// Generated with: appwrite-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// X-Appwrite-Webhook-Signature-256 is "sha256=" plus 64 lowercase hex characters
const SIGNATURE_FORMAT = /^sha256=[0-9a-f]{64}$/;
// Appwrite's delivery ids are 32-character hex strings; accept any plain id without dots
const DELIVERY_ID_FORMAT = /^[A-Za-z0-9_-]{1,255}$/;
// Unix time in seconds: digits only, checked before it is used
const TIMESTAMP_FORMAT = /^\d{1,12}$/;
// No timestamp window unless APPWRITE_WEBHOOK_TOLERANCE_SECONDS is set
const DEFAULT_TOLERANCE_SECONDS = 0;

/**
 * Verify an Appwrite webhook (Appwrite Cloud and self-hosted 2.8+).
 *
 * X-Appwrite-Webhook-Signature-256 = "sha256=" + hex HMAC-SHA256(signature key,
 * "<X-Appwrite-Webhook-Delivery-Id>.<X-Appwrite-Webhook-Timestamp>.<raw body>").
 * Returns { valid, error } so callers can log why a request was rejected.
 */
function verifyAppwriteWebhook({ rawBody, deliveryId, timestamp, signature, secret, toleranceSeconds, now }) {
  if (typeof signature !== 'string' || !SIGNATURE_FORMAT.test(signature)) {
    return { valid: false, error: 'Missing or malformed X-Appwrite-Webhook-Signature-256' };
  }
  if (typeof deliveryId !== 'string' || !DELIVERY_ID_FORMAT.test(deliveryId)) {
    return { valid: false, error: 'Missing or malformed X-Appwrite-Webhook-Delivery-Id' };
  }
  if (typeof timestamp !== 'string' || !TIMESTAMP_FORMAT.test(timestamp)) {
    return { valid: false, error: 'Missing or malformed X-Appwrite-Webhook-Timestamp' };
  }

  const expected = Buffer.from(
    'sha256=' +
      crypto
        .createHmac('sha256', secret)
        .update(`${deliveryId}.${timestamp}.`)
        .update(rawBody)
        .digest('hex')
  );
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }

  // Optional window (APPWRITE_WEBHOOK_TOLERANCE_SECONDS): 0, the default, skips the check.
  // Appwrite signs a fresh timestamp on every attempt and recommends 300 seconds; behind Hookdeck,
  // retries and replays resend the original timestamp, so leave it off (or wide) there
  const tolerance = toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (tolerance > 0) {
    const nowSeconds = Math.floor((now ?? Date.now()) / 1000);
    if (Math.abs(nowSeconds - Number(timestamp)) > tolerance) {
      return { valid: false, error: 'Timestamp outside the tolerance window' };
    }
  }
  return { valid: true };
}

/**
 * Optional timestamp window, read from APPWRITE_WEBHOOK_TOLERANCE_SECONDS.
 * Unset or 0 = no window (the default). A positive whole number of seconds rejects timestamps
 * further than that from now. Appwrite recommends 300 (5 minutes).
 */
function toleranceFromEnv() {
  const value = process.env.APPWRITE_WEBHOOK_TOLERANCE_SECONDS;
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : DEFAULT_TOLERANCE_SECONDS;
}

/**
 * X-Appwrite-Webhook-Events lists every name the event matches, comma-separated and most
 * specific first, e.g. "users.64f0c1.create,users.*.create,users.64f0c1,users.*".
 * It is NOT signed: use it for routing only, never for authorization.
 */
function parseEvents(header) {
  if (typeof header !== 'string') return [];
  return header
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : 'unknown');

// The body is the resource the event is about (a User, Row, File...); every field is untrusted
function handleEvent(events, body) {
  const has = (name) => events.includes(name);
  if (has('users.*.create')) {
    console.log(`User created: ${text(body.$id)} (${text(body.email)})`);
  } else if (has('users.*.delete')) {
    console.log(`User deleted: ${text(body.$id)}`);
  } else if (has('users.*.sessions.*.create')) {
    console.log(`Session created for user ${text(body.userId)}`);
  } else if (has('tablesdb.*.tables.*.rows.*.create') || has('databases.*.collections.*.documents.*.create')) {
    // tablesdb.* replaces the legacy databases.*.collections.*.documents.* names
    console.log(`Row created: ${text(body.$id)} in table ${text(body.$tableId ?? body.$collectionId)}`);
  } else if (has('tablesdb.*.tables.*.rows.*.update') || has('databases.*.collections.*.documents.*.update')) {
    console.log(`Row updated: ${text(body.$id)}`);
  } else if (has('buckets.*.files.*.create')) {
    // Fires for every 5MB chunk: the file is complete when chunksUploaded equals chunksTotal
    const done = typeof body.chunksTotal === 'number' && body.chunksUploaded === body.chunksTotal;
    console.log(`File ${text(body.$id)} uploaded${done ? '' : ' (chunk)'}`);
  } else {
    console.log(`Unhandled Appwrite event: ${events[0] || '(none)'}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/appwrite', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.APPWRITE_WEBHOOK_SECRET;
  if (!secret) {
    console.error('APPWRITE_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const result = verifyAppwriteWebhook({
    rawBody,
    deliveryId: req.headers['x-appwrite-webhook-delivery-id'],
    timestamp: req.headers['x-appwrite-webhook-timestamp'],
    signature: req.headers['x-appwrite-webhook-signature-256'],
    secret,
    toleranceSeconds: toleranceFromEnv(),
  });
  if (!result.valid) {
    console.error(`Appwrite webhook verification failed: ${result.error}`);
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

  // The delivery id is signed and stays the same on every retry: use it as the idempotency key
  console.log(`Appwrite delivery ${req.headers['x-appwrite-webhook-delivery-id']}`);
  handleEvent(parseEvents(req.headers['x-appwrite-webhook-events']), body);

  // Appwrite waits up to 15 seconds: respond quickly and do slow work asynchronously
  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Appwrite webhook server listening on port ${port}`));
}

module.exports = { app, verifyAppwriteWebhook, toleranceFromEnv, parseEvents, handleEvent };
