// Generated with: outline-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Outline-Signature: t=<unix milliseconds>,s=<64-char hex HMAC-SHA256>
const SIGNATURE_RE = /^t=([0-9]+),s=([0-9a-fA-F]{64})$/;

/**
 * Verify an Outline webhook signature.
 *
 * s = hex(HMAC-SHA256(signing secret, `${t}.` + raw body)).
 * The timestamp check is off unless toleranceSeconds > 0, because Hookdeck
 * retries and replays resend the original timestamp.
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string|undefined} header - Outline-Signature header value
 * @param {string|undefined} secret - Signing secret (ol_whs_..., used as-is)
 * @param {number} [toleranceSeconds=0] - Optional replay window in seconds (0 = off)
 * @param {number} [now=Date.now()] - Current time in milliseconds
 * @returns {{ valid: boolean, error?: string }}
 */
function verifyOutlineSignature(rawBody, header, secret, toleranceSeconds = 0, now = Date.now()) {
  if (!secret) return { valid: false, error: 'Webhook secret not configured' };
  if (!header || typeof header !== 'string') {
    return { valid: false, error: 'Missing Outline-Signature header' };
  }

  // Validate the format before touching the signature
  const match = SIGNATURE_RE.exec(header);
  if (!match) return { valid: false, error: 'Malformed Outline-Signature header' };
  const [, timestamp, signature] = match;

  // Signed message as bytes: the header's t value, a literal ".", then the raw body
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), rawBody]))
    .digest('hex');

  const received = Buffer.from(signature.toLowerCase(), 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  if (received.length !== computed.length || !crypto.timingSafeEqual(received, computed)) {
    return { valid: false, error: 'Invalid signature' };
  }

  // Optional replay protection; t is Unix MILLISECONDS
  if (toleranceSeconds > 0 && Math.abs(now - Number(timestamp)) > toleranceSeconds * 1000) {
    return { valid: false, error: 'Timestamp outside tolerance' };
  }

  return { valid: true };
}

app.post('/webhooks/outline',
  // Raw bytes for any content type: the signature covers the exact body
  express.raw({ type: '*/*' }),
  (req, res) => {
    const secret = process.env.OUTLINE_WEBHOOK_SECRET;
    if (!secret) {
      console.error('OUTLINE_WEBHOOK_SECRET is not set');
      return res.status(500).send('Webhook secret not configured');
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const tolerance = Number(process.env.OUTLINE_WEBHOOK_TOLERANCE_SECONDS) || 0;
    const result = verifyOutlineSignature(rawBody, req.headers['outline-signature'], secret, tolerance);
    if (!result.valid) {
      console.error(`Webhook verification failed: ${result.error}`);
      return res.status(401).send(result.error);
    }

    // Parse only after verification
    let delivery;
    try {
      delivery = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).send('Invalid JSON');
    }
    if (delivery === null || typeof delivery !== 'object') {
      return res.status(400).send('Invalid payload');
    }

    // `id` is the delivery id: use it to deduplicate
    const { id, event, actorId, payload } = delivery;
    const objectId = payload?.id;
    const model = payload?.model ?? null; // null if the object no longer exists
    console.log(`Received ${event} (delivery ${id}, actor ${actorId}, object ${objectId})`);

    switch (event) {
      case 'documents.create':
        console.log(`Document created: ${model?.title ?? objectId}`);
        break;

      case 'documents.publish':
        // e.g. announce the document or add it to a search index
        console.log(`Document published: ${model?.title ?? objectId}`);
        break;

      case 'documents.update':
        // e.g. re-index model.text
        console.log(`Document updated: ${model?.title ?? objectId}`);
        break;

      case 'documents.delete':
        console.log(`Document moved to trash: ${objectId}`);
        break;

      case 'collections.create':
        console.log(`Collection created: ${model?.name ?? objectId}`);
        break;

      case 'comments.create':
        console.log(`Comment ${objectId} added to document ${model?.documentId}`);
        break;

      default:
        console.log(`Unhandled event type: ${event}`);
    }

    // Respond within Outline's 5-second timeout; do heavy work asynchronously
    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyOutlineSignature };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/outline`);
  });
}
