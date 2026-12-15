// Generated with: kaufland-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Shop-Signature is a hex SHA-256 HMAC: 64 lowercase hex characters
const SIGNATURE_FORMAT = /^[0-9a-f]{64}$/;
// Shop-Timestamp is a Unix timestamp in seconds: digits only, checked before it is used
const TIMESTAMP_FORMAT = /^\d{1,12}$/;

/**
 * Kaufland's request-signing function (the same one used to sign Seller API calls):
 * hex HMAC-SHA256(secret key, method + "\n" + URI + "\n" + body + "\n" + timestamp)
 */
function signKauflandRequest(method, uri, body, timestamp, secretKey) {
  return crypto
    .createHmac('sha256', secretKey)
    .update(`${method}\n${uri}\n`)
    .update(body)
    .update(`\n${timestamp}`)
    .digest('hex');
}

/**
 * Verify a Kaufland push notification. Kaufland signs it like an API request:
 * method POST, the callback URL exactly as registered, the raw body and the Shop-Timestamp header.
 */
function verifyKauflandNotification({ rawBody, signature, timestamp, callbackUrl, secretKey }) {
  if (typeof signature !== 'string' || !SIGNATURE_FORMAT.test(signature)) {
    return { valid: false, error: 'Missing or malformed Shop-Signature' };
  }
  if (typeof timestamp !== 'string' || !TIMESTAMP_FORMAT.test(timestamp)) {
    return { valid: false, error: 'Missing or malformed Shop-Timestamp' };
  }
  const expected = Buffer.from(signKauflandRequest('POST', callbackUrl, rawBody, timestamp, secretKey));
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  return { valid: true };
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown');

// Most notifications only say WHICH resource changed: fetch it from the Seller API afterwards.
// item_unit_* and buy_box_changed events also carry data in `payload`. Every field is untrusted.
function handleEvent(body) {
  const payload = isObject(body.payload) ? body.payload : {};
  switch (body.event_name) {
    case 'order_new':
    case 'order_unit_new':
    case 'order_unit_status_changed':
      console.log(`${body.event_name}: fetch ${text(body.resource)} (${text(body.storefront)})`);
      break;
    case 'return_new':
    case 'return_status_changed':
    case 'return_unit_status_changed':
      console.log(`${body.event_name}: fetch ${text(body.resource)}`);
      break;
    case 'item_unit_new':
    case 'item_unit_changed':
    case 'item_unit_deleted':
    case 'item_unit_out_of_stock':
    case 'item_unit_live':
    case 'item_unit_not_live':
      console.log(`${body.event_name}: unit ${text(payload.id_unit)} amount ${text(payload.amount)}`);
      break;
    case 'buy_box_changed':
      console.log(`buy_box_changed: product ${text(payload.id_product)} ${text(payload.buy_box_change)}`);
      break;
    default:
      console.log(`Unhandled Kaufland event: ${text(body.event_name)}`);
  }
}

// Subscription check: Kaufland sends GET ?mode=subscribe&challenge=<random> when you subscribe
// or change a subscription, and expects a body containing only the challenge
app.get('/webhooks/kaufland', (req, res) => {
  const { mode, challenge } = req.query;
  if (mode !== 'subscribe' || typeof challenge !== 'string' || challenge === '') {
    return res.status(400).send('Bad request');
  }
  res.set('X-Content-Type-Options', 'nosniff').type('text/plain').send(challenge);
});

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/kaufland', express.raw({ type: '*/*' }), (req, res) => {
  const secretKey = process.env.KAUFLAND_SECRET_KEY;
  // The callback URL comes from configuration, NOT from Host / X-Forwarded-* headers: proxies and
  // tunnels rewrite those, and the signed URL is the one registered with Kaufland, byte for byte
  const callbackUrl = process.env.KAUFLAND_CALLBACK_URL;
  if (!secretKey || !callbackUrl) {
    console.error('KAUFLAND_SECRET_KEY and KAUFLAND_CALLBACK_URL must be set');
    return res.status(500).send('Webhook verification not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const result = verifyKauflandNotification({
    rawBody,
    signature: req.headers['shop-signature'],
    timestamp: req.headers['shop-timestamp'],
    callbackUrl,
    secretKey,
  });
  if (!result.valid) {
    console.error(`Kaufland notification verification failed: ${result.error}`);
    return res.status(401).send('Invalid signature');
  }

  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  if (!isObject(body)) {
    return res.status(400).send('Body must be a JSON object');
  }

  // id_message is the same on every retry of an event: use it as the idempotency key
  console.log(`Kaufland message ${text(body.id_message)}`);
  handleEvent(body);

  // Kaufland needs 200/201/202/204 within 5 seconds: queue slow work
  res.status(200).json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Kaufland webhook server listening on port ${port}`));
}

module.exports = { app, signKauflandRequest, verifyKauflandNotification, handleEvent };
