// Generated with: synthesia-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Synthesia-Signature is the 64-character lowercase hex of a 32-byte digest
const SIG_RE = /^[0-9a-f]{64}$/;

/**
 * Verify a Synthesia webhook signature.
 *
 * hex(HMAC-SHA256(webhook_secret, Synthesia-Timestamp + "." + raw body))
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} signature - Synthesia-Signature header value
 * @param {string} timestamp - Synthesia-Timestamp header value
 * @param {string} secret - Webhook secret returned when the webhook was created
 * @returns {boolean}
 */
function verifySynthesiaSignature(rawBody, signature, timestamp, secret) {
  if (!signature || !timestamp || !secret || !SIG_RE.test(signature)) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('hex');

  // Both are 64 ASCII characters here, so the lengths always match
  return crypto.timingSafeEqual(
    Buffer.from(signature, 'latin1'),
    Buffer.from(expected, 'latin1')
  );
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * The timestamp is Unix seconds.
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

app.post('/webhooks/synthesia',
  // Raw bytes for any content type: the signature covers the exact body
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signature = req.headers['synthesia-signature'];
    const timestamp = req.headers['synthesia-timestamp'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifySynthesiaSignature(rawBody, signature, timestamp, process.env.SYNTHESIA_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    if (!isTimestampFresh(timestamp, Number(process.env.SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS))) {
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
    if (event === null || typeof event !== 'object') {
      return res.status(400).send('Invalid payload');
    }

    const { type } = event;
    const data = event.data && typeof event.data === 'object' ? event.data : {};
    console.log(`Received ${type} for video ${data.id}`);

    // Synthesia expects a response within six seconds: queue slow work
    switch (type) {
      case 'video.completed':
        // data.download, data.captions and data.thumbnail are time-limited URLs.
        // data.callbackId is the metadata you set when creating the video.
        console.log(`Video ${data.id} completed (callbackId ${data.callbackId}, duration ${data.duration})`);
        break;

      case 'video.failed':
        console.log(`Video ${data.id} failed: ${data.message}`);
        break;

      default:
        console.log(`Unhandled event type: ${type}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifySynthesiaSignature, isTimestampFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/synthesia`);
  });
}
