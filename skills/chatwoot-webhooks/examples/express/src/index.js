// Generated with: chatwoot-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// X-Chatwoot-Signature is "sha256=" followed by a 64-character lowercase hex digest
const SIG_RE = /^sha256=[0-9a-f]{64}$/;

/**
 * Verify a Chatwoot webhook signature.
 *
 * X-Chatwoot-Signature = "sha256=" + hex(HMAC-SHA256(secret, "<X-Chatwoot-Timestamp>.<raw body>"))
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} signature - X-Chatwoot-Signature header value
 * @param {string} timestamp - X-Chatwoot-Timestamp header value (Unix seconds)
 * @param {string} secret - Webhook secret from the webhook's edit form in Chatwoot
 * @returns {boolean}
 */
function verifyChatwootSignature(rawBody, signature, timestamp, secret) {
  if (!signature || !timestamp || !secret || typeof signature !== 'string' || !SIG_RE.test(signature)) {
    return false;
  }

  // Build the signed message as bytes: timestamp header as received, '.', raw body
  const expected = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('hex');

  const received = Buffer.from(signature, 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  if (received.length !== computed.length) {
    return false;
  }
  return crypto.timingSafeEqual(received, computed);
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * The timestamp is Unix SECONDS.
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

app.post('/webhooks/chatwoot',
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signature = req.headers['x-chatwoot-signature'];
    const timestamp = req.headers['x-chatwoot-timestamp'];
    const deliveryId = req.headers['x-chatwoot-delivery'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyChatwootSignature(rawBody, signature, timestamp, process.env.CHATWOOT_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    if (!isTimestampFresh(timestamp, Number(process.env.CHATWOOT_WEBHOOK_TOLERANCE_SECONDS))) {
      console.error('Webhook timestamp outside tolerance');
      return res.status(401).send('Timestamp outside tolerance');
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

    // X-Chatwoot-Delivery (when present) is a unique delivery ID: use it for deduplication
    console.log(`Received ${payload.event} (delivery ${deliveryId || 'n/a'})`);

    // Dispatch on the body's `event` field
    switch (payload.event) {
      case 'message_created': {
        // Message payload: id, content, message_type (incoming/outgoing/...), private, conversation, sender
        const conversationId = payload.conversation?.display_id ?? payload.conversation?.id;
        console.log(`Message ${payload.id} (${payload.message_type}) in conversation ${conversationId}`);
        break;
      }

      case 'conversation_created':
        // Conversation payload: id is the conversation number shown in the dashboard
        console.log(`Conversation ${payload.id} created in inbox ${payload.inbox_id}`);
        break;

      case 'conversation_status_changed':
        // status is open, resolved, pending or snoozed
        console.log(`Conversation ${payload.id} is now ${payload.status}`);
        break;

      default:
        // conversation_updated, message_updated, contact_created, webwidget_triggered, ...
        console.log(`Unhandled event type: ${payload.event}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyChatwootSignature, isTimestampFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/chatwoot`);
  });
}
