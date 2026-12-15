// Generated with: printful-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// x-pf-webhook-signature is the hex HMAC-SHA256 digest: 64 hex characters
const SIG_RE = /^[0-9a-f]{64}$/i;
// Printful returns secret_key as a hex string (an even number of hex characters)
const HEX_KEY_RE = /^(?:[0-9a-f]{2})+$/i;

/**
 * Is the configured secret a usable hex string?
 * Buffer.from(str, 'hex') silently truncates at the first bad character,
 * so check before decoding.
 */
function isHexSecret(secretHex) {
  return typeof secretHex === 'string' && HEX_KEY_RE.test(secretHex);
}

/**
 * Verify a Printful API v2 webhook signature.
 *
 * hex(HMAC-SHA256(key = hex-decoded secret_key, msg = raw body bytes))
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string|undefined} signature - x-pf-webhook-signature header value
 * @param {string|undefined} secretHex - secret_key from the webhook configuration (hex)
 * @returns {boolean}
 */
function verifyPrintfulSignature(rawBody, signature, secretHex) {
  if (typeof signature !== 'string' || !SIG_RE.test(signature)) {
    return false;
  }
  if (!isHexSecret(secretHex)) {
    return false;
  }

  // The HMAC key is the decoded bytes, NOT the hex text
  const key = Buffer.from(secretHex, 'hex');
  const expected = crypto.createHmac('sha256', key).update(rawBody).digest();
  const received = Buffer.from(signature, 'hex');

  // Both are 32 bytes after the format check; keep the length guard anyway
  if (received.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(received, expected);
}

app.post('/webhooks/printful',
  express.raw({ type: '*/*' }),
  (req, res) => {
    const secret = process.env.PRINTFUL_WEBHOOK_SECRET;
    if (!isHexSecret(secret)) {
      console.error('PRINTFUL_WEBHOOK_SECRET is not set or is not a hex string');
      return res.status(500).send('Webhook secret not configured');
    }

    const signature = req.get('x-pf-webhook-signature');
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature over the raw bytes before trusting the payload
    if (!verifyPrintfulSignature(rawBody, signature, secret)) {
      console.error('Printful webhook signature verification failed');
      return res.status(401).send('Invalid signature');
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

    const { type, store_id, retries, data } = event;
    // Identifies which webhook configuration sent the event (not secret, not signed)
    const publicKey = req.get('x-pf-webhook-public-key');
    console.log(`Received ${type} for store ${store_id} (retries ${retries}, config ${publicKey})`);

    switch (type) {
      case 'order_created':
        console.log(`Order ${data?.order?.id} created (status ${data?.order?.status})`);
        break;

      case 'order_updated':
        console.log(`Order ${data?.order?.id} updated (status ${data?.order?.status})`);
        break;

      case 'order_failed':
        console.log(`Order ${data?.order?.id} failed: ${data?.reason}`);
        break;

      case 'shipment_sent':
        console.log(`Shipment ${data?.shipment?.id} for order ${data?.order?.id} sent, tracking ${data?.shipment?.tracking_number}`);
        break;

      case 'catalog_stock_updated':
        // data is an array of { catalog_product_id, catalog_variant_id, techniques, availability }
        for (const change of Array.isArray(data) ? data : []) {
          console.log(`Variant ${change.catalog_variant_id} of product ${change.catalog_product_id}: ${change.availability}`);
        }
        break;

      default:
        // order_canceled, shipment_delivered, shipment_returned, ... and anything new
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
module.exports = { app, verifyPrintfulSignature, isHexSecret };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/printful`);
  });
}
