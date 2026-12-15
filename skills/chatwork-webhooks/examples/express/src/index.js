// Generated with: chatwork-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// X-ChatWorkWebhookSignature is the 44-character padded base64 of a 32-byte digest
const SIG_RE = /^[A-Za-z0-9+/]{43}=$/;
// The webhook token is standard base64
const TOKEN_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Decode the webhook token into the HMAC key.
 * Chatwork signs with the token's base64-DECODED bytes, not the token string.
 *
 * @param {string|undefined} token - CHATWORK_WEBHOOK_SECRET (base64, as shown in Chatwork)
 * @returns {Buffer|null} the key, or null if the token is missing or not valid base64
 */
function decodeChatworkToken(token) {
  if (!token) return null;
  // Trim a pasted trailing newline from the env value (never trim the header)
  const t = token.trim();
  // Node's base64 decoder silently skips invalid characters, so validate first
  if (!TOKEN_RE.test(t) || t.length % 4 !== 0) return null;
  const key = Buffer.from(t, 'base64');
  return key.length > 0 ? key : null;
}

/**
 * Verify a Chatwork webhook signature:
 * base64(HMAC-SHA256(key = base64_decode(token), msg = raw body)).
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string|undefined} signature - X-ChatWorkWebhookSignature value
 * @param {string|undefined} token - The webhook token (base64)
 * @returns {boolean}
 */
function verifyChatworkSignature(rawBody, signature, token) {
  if (typeof signature !== 'string' || !SIG_RE.test(signature)) {
    return false;
  }
  const key = decodeChatworkToken(token);
  if (!key) {
    return false;
  }

  const expected = crypto.createHmac('sha256', key).update(rawBody).digest('base64');

  // Both are 44 ASCII characters here, so the lengths always match
  return crypto.timingSafeEqual(
    Buffer.from(signature, 'latin1'),
    Buffer.from(expected, 'latin1')
  );
}

app.post('/webhooks/chatwork',
  // Raw bytes for any content type: the signature covers the exact body
  express.raw({ type: '*/*' }),
  (req, res) => {
    const token = process.env.CHATWORK_WEBHOOK_SECRET;
    if (!decodeChatworkToken(token)) {
      console.error('CHATWORK_WEBHOOK_SECRET is missing or is not valid base64');
      return res.status(500).send('Webhook token not configured');
    }

    // Prefer the header; Chatwork also sends the same value as a query parameter
    const header = req.get('x-chatworkwebhooksignature');
    const query = req.query.chatwork_webhook_signature;
    const signature = header || (typeof query === 'string' ? query : undefined);
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyChatworkSignature(rawBody, signature, token)) {
      console.error('Chatwork webhook signature verification failed');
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

    const { webhook_setting_id, webhook_event_type, webhook_event_time } = payload;
    const event = payload.webhook_event || {};
    console.log(`Received ${webhook_event_type} (setting ${webhook_setting_id}, time ${webhook_event_time})`);

    // Chatwork never retries and expects a 200 within 10 seconds:
    // queue slow work instead of doing it here.
    switch (webhook_event_type) {
      case 'message_created':
        // Skip your bot's own messages (account_id) to avoid reply loops
        console.log(`Message ${event.message_id} posted in room ${event.room_id} by ${event.account_id}`);
        break;

      case 'message_updated':
        console.log(`Message ${event.message_id} edited in room ${event.room_id} (update_time ${event.update_time})`);
        break;

      case 'mention_to_me':
        console.log(`Account ${event.from_account_id} mentioned ${event.to_account_id} in room ${event.room_id}`);
        break;

      default:
        console.log(`Unhandled event type: ${webhook_event_type}`);
    }

    // Keep the response small (Chatwork's limit is 2,048 bytes)
    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyChatworkSignature, decodeChatworkToken };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/chatwork`);
  });
}
