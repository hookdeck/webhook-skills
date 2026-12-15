// Generated with: patreon-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// X-Patreon-Signature is the hex of a 16-byte HMAC-MD5 digest: 32 hex characters
const SIG_RE = /^[0-9a-fA-F]{32}$/;

/**
 * Verify a Patreon webhook signature.
 *
 * hex(HMAC-MD5(webhook secret, raw body)). MD5, not SHA-256. Nothing else is signed.
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} signature - X-Patreon-Signature header value
 * @param {string} secret - The webhook's secret
 * @returns {boolean}
 */
function verifyPatreonSignature(rawBody, signature, secret) {
  // Validate the format before decoding: Buffer.from(x, 'hex') silently
  // stops at the first invalid character
  if (!signature || !secret || typeof signature !== 'string' || !SIG_RE.test(signature)) {
    return false;
  }

  const expected = crypto.createHmac('md5', secret).update(rawBody).digest();
  const received = Buffer.from(signature, 'hex');

  // timingSafeEqual throws on unequal lengths, so check first
  if (received.length !== expected.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(received, expected);
  } catch {
    return false;
  }
}

app.post('/webhooks/patreon',
  // Any content type is read as raw bytes: the signature covers the exact body
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signature = req.headers['x-patreon-signature'];
    const eventType = req.headers['x-patreon-event'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload (or the event header)
    if (!verifyPatreonSignature(rawBody, signature, process.env.PATREON_WEBHOOK_SECRET)) {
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

    // JSON:API document: the changed resource is in `data`, related ones in `included`
    const resource = payload.data || {};
    const attributes = resource.attributes || {};
    console.log(`Received ${eventType} for ${resource.type} ${resource.id}`);

    // The event name is only in the X-Patreon-Event header
    switch (eventType) {
      case 'members:pledge:create':
        // New paid pledge: grant access for the entitled tiers
        console.log(`New pledge: ${attributes.currently_entitled_amount_cents} cents, status ${attributes.patron_status}`);
        break;

      case 'members:pledge:update':
        // Upgrade or downgrade: re-check relationships.currently_entitled_tiers
        console.log(`Pledge changed: now ${attributes.currently_entitled_amount_cents} cents`);
        break;

      case 'members:pledge:delete':
        // Pledge deleted: schedule access removal
        console.log(`Pledge deleted for member ${resource.id}`);
        break;

      case 'members:update':
        // Includes charge events: sync patron_status and last_charge_status
        console.log(`Member updated: ${attributes.patron_status}, last charge ${attributes.last_charge_status}`);
        break;

      case 'posts:publish':
        console.log(`Post published: ${attributes.title} ${attributes.url}`);
        break;

      default:
        // members:create, members:delete, posts:update, posts:delete and anything new
        console.log(`Unhandled event type: ${eventType}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyPatreonSignature };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/patreon`);
  });
}
