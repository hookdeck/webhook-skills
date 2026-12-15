// Generated with: ahasend-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Each webhook-signature entry is "v1," + the 44-char padded base64 of a 32-byte digest
const SIG_RE = /^[A-Za-z0-9+/]{43}=$/;

/**
 * Verify an AhaSend webhook (Standard Webhooks headers).
 *
 * webhook-signature holds space-separated "v1,<base64>" entries. Each is
 * base64(HMAC-SHA256(key, "<webhook-id>.<webhook-timestamp>.<raw body>")), where
 * the key is the WHOLE secret string as UTF-8, aha-whsec- (or aha-rsec-) prefix
 * included. Do not strip the prefix and do not base64-decode the secret.
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} id - webhook-id header value
 * @param {string} timestamp - webhook-timestamp header value (Unix seconds)
 * @param {string} signatureHeader - webhook-signature header value
 * @param {string} secret - AhaSend webhook secret, exactly as returned
 * @returns {boolean}
 */
function verifyAhaSendSignature(rawBody, id, timestamp, signatureHeader, secret) {
  for (const value of [id, timestamp, signatureHeader, secret]) {
    if (typeof value !== 'string' || value === '') return false;
  }

  // Signed message as bytes: header values exactly as received (Node exposes header
  // strings as latin1, so 'latin1' gives back the original bytes), then the raw body
  const signedContent = Buffer.concat([
    Buffer.from(`${id}.${timestamp}.`, 'latin1'),
    rawBody,
  ]);
  const expected = Buffer.from(
    crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(signedContent).digest('base64'),
    'latin1'
  );

  // Accept the delivery if any v1 entry matches; skip other versions and malformed entries
  return signatureHeader.split(' ').some((entry) => {
    const comma = entry.indexOf(',');
    if (comma === -1 || entry.slice(0, comma) !== 'v1') return false;
    const signature = entry.slice(comma + 1);
    if (!SIG_RE.test(signature)) return false;
    const provided = Buffer.from(signature, 'latin1');
    if (provided.length !== expected.length) return false;
    try {
      return crypto.timingSafeEqual(provided, expected);
    } catch {
      return false;
    }
  });
}

/**
 * Optional replay protection, OFF by default. Hookdeck retries and replays resend
 * the original webhook-timestamp, so a fixed window would reject legitimate retries.
 * Set AHASEND_WEBHOOK_TOLERANCE_SECONDS to a positive whole number to opt in.
 */
function toleranceSeconds() {
  const raw = (process.env.AHASEND_WEBHOOK_TOLERANCE_SECONDS ?? '').trim();
  if (raw === '') return 0;
  if (!/^\d+$/.test(raw)) {
    console.warn('AHASEND_WEBHOOK_TOLERANCE_SECONDS is not a whole number; timestamp check is off');
    return 0;
  }
  return Number(raw);
}

function isTimestampFresh(timestamp, tolerance, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!tolerance || tolerance <= 0) return true;
  if (!/^\d+$/.test(timestamp)) return false;
  return Math.abs(nowSeconds - Number(timestamp)) <= tolerance;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Raw body is required: the signature covers the exact bytes AhaSend sent.
// type: '*/*' so any content type reaches the verifier as a Buffer.
// AhaSend's documented ceiling for a delivery is 30,000,000 bytes.
app.post('/webhooks/ahasend', express.raw({ type: '*/*', limit: 30_000_000 }), (req, res) => {
  const secret = process.env.AHASEND_WEBHOOK_SECRET;
  if (!secret) {
    console.error('AHASEND_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const id = req.headers['webhook-id'];
  const timestamp = req.headers['webhook-timestamp'];
  const signature = req.headers['webhook-signature'];

  // Verify the signature before trusting the payload
  if (!verifyAhaSendSignature(rawBody, id, timestamp, signature, secret)) {
    console.error('AhaSend webhook signature verification failed');
    return res.status(401).send('Invalid signature');
  }

  if (!isTimestampFresh(timestamp, toleranceSeconds())) {
    console.error('AhaSend webhook timestamp outside tolerance');
    return res.status(401).send('Timestamp outside tolerance');
  }

  // Parse only after verification
  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  if (!isObject(event)) {
    return res.status(400).send('Invalid payload');
  }

  const data = isObject(event.data) ? event.data : {};
  // webhook-id identifies the delivery across retries: use it as the idempotency key.
  // The payload's webhook_id identifies the configured webhook, not the delivery.
  console.log(`Received ${event.type} (delivery ${id})`);

  switch (event.type) {
    case 'message.delivered':
      console.log(`Message ${data.id} delivered to ${data.recipient}`);
      break;

    case 'message.bounced':
      // delivery_attempt is present for a direct SMTP rejection, absent for an out-of-band bounce
      console.log(`Message ${data.id} bounced for ${data.recipient}`, data.delivery_attempt ?? '');
      break;

    case 'message.failed':
      console.log(`Message ${data.id} failed for ${data.recipient}`);
      break;

    case 'message.opened':
      console.log(`Message ${data.id} opened by ${data.recipient}`);
      break;

    case 'message.clicked':
      console.log(`Message ${data.id} link clicked by ${data.recipient}: ${data.url}`);
      break;

    case 'suppression.created':
      console.log(`Suppression created for ${data.recipient} (${data.reason})`);
      break;

    default:
      // Acknowledge every other verified event type (including new ones) with 2xx
      console.log(`Unhandled event type: ${event.type}`);
  }

  return res.status(200).json({ received: true });
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyAhaSendSignature, isTimestampFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/ahasend`);
  });
}
