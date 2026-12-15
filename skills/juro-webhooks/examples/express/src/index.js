// Generated with: juro-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// `signature: sha256 <hex>`: the prefix, one space, then 64 lowercase hex characters
const SIG_RE = /^sha256 ([0-9a-f]{64})$/;

/**
 * Verify a Juro webhook signature.
 *
 * signature = "sha256 " + hex(HMAC-SHA256(secret_key, raw body))
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string|undefined} signatureHeader - `signature` header value
 * @param {string|undefined} secret - The secret key set on the webhook in Juro
 * @returns {boolean}
 */
function verifyJuroSignature(rawBody, signatureHeader, secret) {
  const match = typeof signatureHeader === 'string' && SIG_RE.exec(signatureHeader);
  if (!match || !secret) {
    return false;
  }

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  // Both are 64 ASCII characters here, so the lengths always match
  return crypto.timingSafeEqual(
    Buffer.from(match[1], 'latin1'),
    Buffer.from(expected, 'latin1')
  );
}

app.post('/webhooks/juro',
  // Raw bytes for any content type: the signature covers the exact body
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signature = req.headers['signature'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyJuroSignature(rawBody, signature, process.env.JURO_WEBHOOK_SECRET)) {
      console.error('Juro webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    // Parse only after verification
    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).send('Invalid JSON');
    }
    if (payload === null || typeof payload !== 'object') {
      return res.status(400).send('Invalid payload');
    }

    // `event` is an object; its `type` is the event name. `contract` is the contract object.
    const type = payload.event?.type;
    const contract = payload.contract ?? {};
    console.log(`Received Juro ${type} for contract ${contract.id} (${contract.name})`);

    switch (type) {
      case 'contract.created':
        // A contract instance has been generated: create the matching record
        console.log(`Contract created from template ${contract.template?.name}`);
        break;

      case 'contract.signed':
        // A contract instance was signed: check contract.status to see if it is fully signed
        console.log(`Contract signed, status ${contract.status}`);
        break;

      case 'contract.approval_requested':
        // An approval request was sent out by email
        console.log(`Approval requested for contract ${contract.id}`);
        break;

      case 'contract.approval_process_finished':
        // Everyone has approved the contract
        console.log(`Contract ${contract.id} fully approved`);
        break;

      default:
        // contract.commented, contract.deleted, contract.pdf_generated, ... and anything new
        console.log(`Unhandled Juro event type: ${type}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyJuroSignature };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/juro`);
  });
}
