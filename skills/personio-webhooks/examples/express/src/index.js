// Generated with: personio-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Each signature entry is the lowercase hex of a 32-byte HMAC-SHA256 digest
const HEX64 = /^[0-9a-f]{64}$/;

// X-Personio-Webhook-Timestamp: ISO-8601 UTC, seconds precision, `Z` suffix
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * Verify a Personio webhook signature.
 *
 * Each entry of X-Personio-Webhook-Signature (comma-separated; two during a
 * secret rotation) is hex(HMAC-SHA256(secret, `${timestamp}.${rawBody}`)).
 * The request is authentic if ANY entry matches.
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} signatureHeader - X-Personio-Webhook-Signature header value
 * @param {string} timestamp - X-Personio-Webhook-Timestamp header value, as received
 * @param {string} secret - Signing secret, used verbatim as the HMAC key
 * @returns {boolean}
 */
function verifyPersonioSignature(rawBody, signatureHeader, timestamp, secret) {
  if (!signatureHeader || !timestamp || !secret || !Buffer.isBuffer(rawBody)) {
    return false;
  }

  // Build the signed message as bytes: timestamp + '.' + raw body
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.', 'utf8'), rawBody]))
    .digest(); // 32 bytes

  return signatureHeader.split(',').some((entry) => {
    // Validate the format before decoding; malformed entries never match
    if (!HEX64.test(entry)) return false;
    try {
      // Both buffers are 32 bytes here
      return crypto.timingSafeEqual(Buffer.from(entry, 'hex'), expected);
    } catch {
      return false;
    }
  });
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 */
function isTimestampFresh(timestamp, toleranceSeconds, now = Date.now()) {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (typeof timestamp !== 'string' || !ISO_UTC.test(timestamp)) {
    return false;
  }
  const sentAt = Date.parse(timestamp);
  if (Number.isNaN(sentAt)) {
    return false;
  }
  return Math.abs(now - sentAt) <= toleranceSeconds * 1000;
}

app.post('/webhooks/personio',
  // Raw bytes for every content type: the signature covers the exact body
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signatureHeader = req.headers['x-personio-webhook-signature'];
    const timestamp = req.headers['x-personio-webhook-timestamp'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyPersonioSignature(rawBody, signatureHeader, timestamp, process.env.PERSONIO_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    if (!isTimestampFresh(timestamp, Number(process.env.PERSONIO_WEBHOOK_TOLERANCE_SECONDS))) {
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

    const { event_name, company_id, occurred_at, payload = {} } = event;
    console.log(`Received ${event_name} for company ${company_id} at ${occurred_at}`);

    // Payloads are thin (IDs only): fetch the full record from the Personio API.
    // Respond within 3 seconds; move slow work to a queue.
    switch (event_name) {
      case 'person.created':
        console.log(`Person created: ${payload.person?.id}`);
        break;

      case 'person.updated':
        console.log(`Person updated: ${payload.person?.id}`);
        break;

      case 'employment.created':
        console.log(`Employment created for person ${payload.employment?.person_id}`);
        break;

      case 'employment.updated':
        console.log(`Employment updated for person ${payload.employment?.person_id}`);
        break;

      case 'ping':
        // Sent by POST /v2/webhooks/{id}/ping
        console.log('Ping received');
        break;

      default:
        // person.deleted, employment.*, absence-period.*, attendance-period.*,
        // document.* and anything new
        console.log(`Unhandled event type: ${event_name}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyPersonioSignature, isTimestampFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/personio`);
  });
}
