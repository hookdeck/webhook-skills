// Generated with: xobin-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// x-xobin-signature is the 43-character unpadded base64url of a 32-byte digest
const SIG_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Verify a Xobin webhook signature.
 *
 * x-xobin-signature = base64url(HMAC-SHA256(secret, raw body)), no padding.
 * The secret is the custom webhook secret, or the company API key if none
 * was set, used as UTF-8 bytes.
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string|undefined} signature - x-xobin-signature header value
 * @param {string|undefined} secret - Webhook secret or company API key
 * @returns {boolean}
 */
function verifyXobinSignature(rawBody, signature, secret) {
  if (typeof signature !== 'string' || !secret || !SIG_RE.test(signature)) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('base64url'); // URL-safe alphabet, no '=' padding

  const received = Buffer.from(signature, 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  if (received.length !== computed.length) {
    return false;
  }
  return crypto.timingSafeEqual(received, computed);
}

app.post('/webhooks/xobin',
  // Read any content type as bytes: the signature covers the exact raw body
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signature = req.headers['x-xobin-signature'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyXobinSignature(rawBody, signature, process.env.XOBIN_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    // Parse only after verification
    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).send('Invalid JSON');
    }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      return res.status(400).send('Invalid payload');
    }

    // The event name is in the body's `event` field and the x-xobin-event header
    const eventType = payload.event || req.headers['x-xobin-event'];
    const companyId = req.headers['x-company-id'];

    switch (eventType) {
      case 'tracks.applicant.completed': {
        const { event_id, track, stage, applicant, source } = payload;
        console.log(
          `Applicant ${applicant?.application_id} completed track ${track?.id} ` +
          `(stage ${stage?.name}, source ${source}, event ${event_id}, company ${companyId})`
        );
        // e.g. create the candidate in your ATS, using event_id for idempotency
        break;
      }

      case 'assessments.create':
      case 'assessments.updates':
        console.log(`${eventType}: assessment ${payload.data?.assessment_id} (${payload.data?.status})`);
        break;

      default:
        // Other events, and workflow payloads without an `event` field
        console.log(`Unhandled Xobin event: ${eventType ?? 'unknown'}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyXobinSignature };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/xobin`);
  });
}
