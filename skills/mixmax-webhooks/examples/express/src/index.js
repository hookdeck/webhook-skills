// Generated with: mixmax-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// X-Mixmax-Signature is "v1," followed by the 44-character padded base64 of a 32-byte digest
const SIG_RE = /^v1,[A-Za-z0-9+/]{43}=$/;
// The part of the secret after "whsec_" is standard base64
const SECRET_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * The HMAC key: the secret with "whsec_" removed, base64-decoded.
 * Returns null for a missing or malformed secret, so verification fails closed.
 */
function signingKey(secret) {
  if (!secret) return null;
  const trimmed = secret.trim();
  const encoded = trimmed.startsWith('whsec_') ? trimmed.slice('whsec_'.length) : trimmed;
  if (!SECRET_RE.test(encoded)) return null;
  const key = Buffer.from(encoded, 'base64');
  return key.length > 0 ? key : null;
}

/**
 * Verify a Mixmax webhook signature.
 *
 * X-Mixmax-Signature = "v1," + base64(HMAC-SHA256(key, "<webhook-id>.<timestamp>.<raw body>"))
 * where key = base64-decode(secret without "whsec_").
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} webhookId - X-Mixmax-Webhook-Id header value
 * @param {string} timestamp - X-Mixmax-Timestamp header value (Unix seconds)
 * @param {string} signature - X-Mixmax-Signature header value
 * @param {string} secret - Signing secret (whsec_...)
 * @returns {boolean}
 */
function verifyMixmaxSignature(rawBody, webhookId, timestamp, signature, secret) {
  if (!webhookId || !timestamp || !signature || !SIG_RE.test(signature)) {
    return false;
  }
  const key = signingKey(secret);
  if (!key) return false;

  // Header values exactly as received (not trimmed or parsed), then the raw body bytes
  const message = Buffer.concat([
    Buffer.from(webhookId, 'latin1'),
    Buffer.from('.', 'utf8'),
    Buffer.from(timestamp, 'latin1'),
    Buffer.from('.', 'utf8'),
    rawBody,
  ]);
  const expected = crypto.createHmac('sha256', key).update(message).digest('base64');

  // Both are 44 ASCII characters here, so the lengths always match
  const received = Buffer.from(signature.slice(3), 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  try {
    return received.length === computed.length && crypto.timingSafeEqual(received, computed);
  } catch {
    return false;
  }
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * X-Mixmax-Timestamp is Unix SECONDS.
 */
function isTimestampFresh(timestamp, toleranceSeconds, nowSeconds = Date.now() / 1000) {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!/^\d+$/.test(timestamp)) {
    return false;
  }
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}

app.post('/webhooks/mixmax',
  express.raw({ type: '*/*' }),
  (req, res) => {
    const webhookId = req.headers['x-mixmax-webhook-id'];
    const timestamp = req.headers['x-mixmax-timestamp'];
    const signature = req.headers['x-mixmax-signature'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyMixmaxSignature(rawBody, webhookId, timestamp, signature, process.env.MIXMAX_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    if (!isTimestampFresh(timestamp, Number(process.env.MIXMAX_WEBHOOK_TOLERANCE_SECONDS))) {
      console.error('Webhook timestamp outside tolerance');
      return res.status(401).send('Timestamp outside tolerance');
    }

    // Parse only after verification
    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).send('Invalid JSON');
    }
    if (event === null || typeof event !== 'object' || Array.isArray(event)) {
      return res.status(400).send('Invalid payload');
    }

    // "Send test event" deliveries carry "test": true and placeholder ids
    if (event.test === true) {
      console.log(`Test event received: ${event.eventName}`);
      return res.status(200).json({ received: true });
    }

    const { eventName } = event;

    // Delivery is at least once and in no particular order: make handlers idempotent.
    // call:recording-available carries eventId; call:started/completed dedupe on callId + eventName.
    switch (eventName) {
      case 'call:recording-available':
        // Download the audio from recordingUrl with an API token (X-API-Token)
        console.log(`Recording ready for call ${event.callId} (event ${event.eventId}): ${event.recordingUrl}`);
        break;

      case 'call:started':
        console.log(`Call ${event.callId} started by user ${event.userId} to ${event.phoneNumber}`);
        break;

      case 'call:completed':
        console.log(`Call ${event.callId} completed at ${event.completedAt}`);
        break;

      case 'message:received':
        console.log(`Email received: ${event.subject} (thread ${event.threadId})`);
        break;

      case 'opened':
        console.log(`Message ${event.messageId} opened by ${event.recipientEmail}`);
        break;

      case undefined:
        // Actions with transforms or a custom payload send their own body without eventName
        console.log('Received a custom webhook payload');
        break;

      default:
        console.log(`Unhandled event: ${eventName}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyMixmaxSignature, isTimestampFresh, signingKey };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/mixmax`);
  });
}
