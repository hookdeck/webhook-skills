// Generated with: usps-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config();
const express = require('express');
const crypto = require('crypto');

const app = express();

/**
 * Verify a USPS webhook signature.
 *
 * USPS signs `timestamp + payload` (the envelope's `timestamp` field
 * concatenated with the raw, stringified `payload` field) with HMAC-SHA256
 * keyed on the subscription `secret`, and sends the Base64 digest in the
 * `X-HMAC` header (deprecated alias: `hmac-header`).
 *
 * @param {string} timestamp - Envelope `timestamp` field
 * @param {string} payload - Envelope `payload` field (raw stringified JSON, unmodified)
 * @param {string} hmacHeader - X-HMAC header value
 * @param {string} secret - 32-char subscription secret
 * @returns {boolean} Whether the signature is valid
 */
function verifyUspsSignature(timestamp, payload, hmacHeader, secret) {
  if (!hmacHeader || !secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(timestamp + payload)
    .digest('base64');
  try {
    return crypto.timingSafeEqual(Buffer.from(hmacHeader), Buffer.from(expected));
  } catch {
    return false; // buffer length mismatch = invalid
  }
}

// Warn once, not per request, when the subscription has no signing secret
let warnedNoSecret = false;
function warnNoSecretOnce() {
  if (warnedNoSecret) return;
  warnedNoSecret = true;
  console.warn(
    'USPS_WEBHOOK_SECRET is not set: USPS notifications are being processed with ' +
    'NO per-message verification. Restrict inbound traffic to the USPS source IP ' +
    'ranges, or recreate the subscription with a 32-char `secret`.'
  );
}

// USPS webhook endpoint. The signature covers two envelope *fields*
// (timestamp + payload), not the raw body - but we take the body as a Buffer
// and parse it ourselves so no body parser touches the `payload` string first.
app.post('/webhooks/usps',
  express.raw({ type: '*/*' }),
  async (req, res) => {
    const hmacHeader = req.headers['x-hmac'] || req.headers['hmac-header'];
    const secret = process.env.USPS_WEBHOOK_SECRET;

    // Parse the envelope so we can read the signed fields (timestamp + payload).
    // The inner `payload` is used verbatim for verification - never re-serialize it.
    let envelope;
    try {
      envelope = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).send('Invalid JSON');
    }

    const { subscriptionType, timestamp, payload } = envelope;

    // Verify the signature over `timestamp + payload`. A subscription created
    // without a `secret` gets no X-HMAC header at all, so there is nothing to
    // verify - that is an explicit, documented branch (see
    // references/verification.md), not an accidental bypass.
    if (!secret) {
      warnNoSecretOnce();
    } else if (!verifyUspsSignature(timestamp, payload, hmacHeader, secret)) {
      console.error('Webhook signature verification failed');
      return res.status(400).send('Invalid signature');
    }

    // Only now is it safe to parse the inner payload
    let tracking;
    try {
      tracking = JSON.parse(payload);
    } catch {
      return res.status(400).send('Invalid payload');
    }

    console.log(`Received ${subscriptionType} notification (${envelope.subscriptionId})`);

    // Dispatch on subscription type. Both documented tracking shapes (standard and
    // Detailed Scan) carry `TRACKING`; keep the default branch for other topics
    // - see references/overview.md.
    switch (subscriptionType) {
      case 'TRACKING':
        handleTrackingEvent(tracking);
        break;
      default:
        console.log(`Unhandled subscriptionType: ${subscriptionType}`);
    }

    // Acknowledge quickly with exactly 200: USPS retries anything else for 24 hours,
    // then suspends the listener URL. Do heavy work async.
    res.status(200).send('OK');
  }
);

/**
 * Handle a TRACKING notification payload.
 *
 * `status` is free text (e.g. "Delivered, Front Door/Porch"), so route on each
 * scan's `eventCode` (USPS Publication 199, Appendix G) instead of exact status
 * strings. There is no delivery ID: store scans keyed on tracking number,
 * `eventCode` and `GMTTimestamp` so a retried notification is a no-op.
 */
function handleTrackingEvent(tracking) {
  console.log(`Tracking ${tracking.trackingNumber}: ${tracking.status}`);

  for (const scan of tracking.trackingEvents || []) {
    console.log(`  scan ${scan.eventCode} (${scan.eventType}) at ${scan.GMTTimestamp}`);
    // Your code: upsert the scan by trackingNumber + eventCode + GMTTimestamp,
    // and update the item's status only if GMTTimestamp is newer than what you have
  }
}

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyUspsSignature };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/usps`);
  });
}
