// Generated with: pinwheel-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// x-pinwheel-signature is "v2=" followed by the hex of a 32-byte digest
const SIG_RE = /^v2=[0-9a-fA-F]{64}$/;

/**
 * Verify a Pinwheel webhook signature.
 *
 * "v2=" + hex(HMAC-SHA256(API secret, "v2:" + x-timestamp + ":" + raw body))
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} signature - x-pinwheel-signature header value
 * @param {string} timestamp - x-timestamp header value (Unix seconds)
 * @param {string} apiSecret - Pinwheel API secret
 * @returns {boolean}
 */
function verifyPinwheelSignature(rawBody, signature, timestamp, apiSecret) {
  if (
    typeof signature !== 'string' ||
    typeof timestamp !== 'string' ||
    !timestamp ||
    !apiSecret ||
    !SIG_RE.test(signature)
  ) {
    return false;
  }

  // Build the signed message as bytes; the header value is used exactly as received
  const message = Buffer.concat([
    Buffer.from('v2:', 'utf8'),
    Buffer.from(timestamp, 'latin1'),
    Buffer.from(':', 'utf8'),
    rawBody,
  ]);
  const expected = crypto
    .createHmac('sha256', Buffer.from(apiSecret, 'utf8'))
    .update(message)
    .digest();

  // Safe to decode: the format (64 hex characters) was checked above
  const received = Buffer.from(signature.slice(3), 'hex');
  try {
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  } catch {
    return false;
  }
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * x-timestamp is Unix SECONDS.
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

app.post('/webhooks/pinwheel',
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signature = req.headers['x-pinwheel-signature'];
    const timestamp = req.headers['x-timestamp'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyPinwheelSignature(rawBody, signature, timestamp, process.env.PINWHEEL_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    if (!isTimestampFresh(timestamp, Number(process.env.PINWHEEL_WEBHOOK_TOLERANCE_SECONDS))) {
      console.error('Webhook timestamp outside tolerance');
      return res.status(401).send('Timestamp outside tolerance');
    }

    // Parse only after verification
    let body;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).send('Invalid JSON');
    }
    if (body === null || typeof body !== 'object') {
      return res.status(400).send('Invalid payload');
    }

    const { event, event_id, payload = {} } = body;
    // event_id is unique per event: use it to deduplicate (delivery is at least once)
    console.log(`Received ${event} (event_id ${event_id}) for account ${payload.account_id}`);

    // Job events report success, error or pending (a final event follows within 24h)
    if (payload.outcome && payload.outcome !== 'success') {
      console.log(`Job outcome: ${payload.outcome}`, payload.error_code ?? '');
    }

    switch (event) {
      case 'account.added':
        // Store account_id against your user (end_user_id)
        console.log(`Account ${payload.account_id} added on ${payload.platform_name}`);
        break;

      case 'direct_deposit_switch.added':
        // params.action is full_switch or partial_switch
        console.log(`Direct deposit switch ${payload.outcome} (${payload.params?.action ?? 'unknown action'})`);
        break;

      case 'income.added':
        // Next, call Get Income for payload.account_id
        console.log(`Income data ready for account ${payload.account_id}`);
        break;

      case 'employment.added':
        // Next, call Get Employment for payload.account_id
        console.log(`Employment data ready for account ${payload.account_id}`);
        break;

      case 'paystubs.added':
        // payload.added / payload.deleted list paystub IDs
        console.log(`Paystubs added: ${(payload.added ?? []).length}, deleted: ${(payload.deleted ?? []).length}`);
        break;

      default:
        console.log(`Unhandled event type: ${event}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyPinwheelSignature, isTimestampFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/pinwheel`);
  });
}
