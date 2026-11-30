// Generated with: twitter-webhooks skill
// https://github.com/hookdeck/webhook-skills

require('dotenv').config();
const express = require('express');
const crypto = require('crypto');

const app = express();

const OAUTH2_HEADER = 'x-twitter-webhooks-signature-oauth2';
const LEGACY_HEADER = 'x-twitter-webhooks-signature';

// Keys that sit beside the activity key in an Account Activity API (AAA) payload.
const AAA_NON_ACTIVITY_KEYS = new Set(['for_user_id', 'user_has_blocked', 'is_blocked_by', 'users', 'apps']);

/**
 * `sha256=` + base64(HMAC-SHA256(secret, message)).
 *
 * The same primitive produces the CRC `response_token` (message = crc_token)
 * and both signature headers (message = raw body).
 *
 * @param {string|Buffer} message - crc_token string, or raw request body
 * @param {string} secret - OAuth 2.0 client secret or OAuth 1.0 consumer secret
 * @returns {string}
 */
function buildSignature(message, secret) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(message).digest('base64');
}

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Verify an X webhook POST.
 *
 * X-Twitter-Webhooks-Signature-OAuth2 is keyed with the OAuth 2.0 client secret
 * (recommended); X-Twitter-Webhooks-Signature with the OAuth 1.0 consumer secret
 * (legacy). An app may receive either or both, so accept a match on any header
 * you hold the secret for.
 *
 * @param {Buffer|string} rawBody - Raw request body (unparsed)
 * @param {object} headers - Request headers (lower-cased names)
 * @param {{clientSecret?: string, consumerSecret?: string}} secrets
 * @returns {boolean}
 */
function verifyTwitterSignature(rawBody, headers, { clientSecret, consumerSecret } = {}) {
  const checks = [
    [headers[OAUTH2_HEADER], clientSecret],
    [headers[LEGACY_HEADER], consumerSecret],
  ];
  return checks.some(([signature, secret]) =>
    typeof signature === 'string' && !!secret && safeEqual(signature, buildSignature(rawBody, secret))
  );
}

function secrets() {
  return {
    clientSecret: process.env.TWITTER_CLIENT_SECRET,
    consumerSecret: process.env.TWITTER_CONSUMER_SECRET,
  };
}

/**
 * The event type: `data.event_type` on X Activity API (XAA) payloads, or the
 * activity key (`tweet_create_events`, `user_event`, ...) on AAA payloads.
 */
function eventTypeOf(payload) {
  if (payload && payload.data && typeof payload.data.event_type === 'string') {
    return payload.data.event_type;
  }
  return Object.keys(payload || {}).find((key) => !AAA_NON_ACTIVITY_KEYS.has(key));
}

// CRC (Challenge-Response Check): X sends GET ?crc_token=... when the webhook is
// created, on PUT /2/webhooks/:id and periodically. A wrong answer marks the
// webhook invalid and stops delivery.
app.get('/webhooks/twitter', (req, res) => {
  const crcToken = req.query.crc_token;
  // Use the OAuth 2.0 client secret when the app has one, as X recommends.
  const { clientSecret, consumerSecret } = secrets();
  const secret = clientSecret || consumerSecret;

  if (!crcToken) {
    return res.status(400).send('Missing crc_token');
  }
  if (!secret) {
    return res.status(500).send('Server misconfigured: set TWITTER_CLIENT_SECRET');
  }

  return res.status(200).json({ response_token: buildSignature(String(crcToken), secret) });
});

// Event deliveries: verify against the raw body, before parsing.
app.post('/webhooks/twitter', express.raw({ type: '*/*' }), (req, res) => {
  const rawBody = req.body; // Buffer from express.raw()

  if (!verifyTwitterSignature(rawBody, req.headers, secrets())) {
    console.error('X signature verification failed');
    return res.status(401).send('Invalid signature');
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }

  const eventType = eventTypeOf(payload);

  switch (eventType) {
    // X Activity API events
    case 'post.create':
    case 'post.mention.create':
    case 'post.reply.create':
      console.log(`${eventType} ${payload.data.event_uuid}: post ${payload.data.payload.id}`);
      // Your code: handle the Post in data.payload
      break;
    case 'like.create':
    case 'follow.follow':
    case 'follow.unfollow':
      console.log(`${eventType} for filter ${JSON.stringify(payload.data.filter)}`);
      // Your code: update likes or followers
      break;
    case 'dm.received':
    case 'dm.sent':
      console.log(`${eventType} ${payload.data.event_uuid}`);
      // Your code: handle the direct message in data.payload
      break;
    case 'oauth.revoke':
      console.log(`oauth.revoke for user ${payload.data.payload.user_id}`);
      // Your code: remove the revoked user's state
      break;

    // Account Activity API payloads (end of life February 28, 2027)
    case 'tweet_create_events':
    case 'favorite_events':
    case 'follow_events':
    case 'direct_message_events':
      console.log(`${eventType} for ${payload.for_user_id}: ${payload[eventType].length} item(s)`);
      // Your code: handle each object in the array; follow_events items carry type follow or unfollow
      break;
    case 'user_event':
      console.log('user_event: authorization revoked');
      // Your code: remove the revoked user's state
      break;

    default:
      console.log(`Unhandled X event: ${eventType}`);
  }

  // Acknowledge within 10 seconds. X can deliver an event more than once, so
  // process idempotently.
  return res.status(200).send('OK');
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export for testing
module.exports = { app, buildSignature, verifyTwitterSignature, eventTypeOf };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: http://localhost:${PORT}/webhooks/twitter`);
  });
}
