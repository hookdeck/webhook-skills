// Generated with: multisafepay-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// The Auth header is standard base64 of "<timestamp>:<128 lowercase hex chars>" (HMAC-SHA512)
const BASE64_FORMAT = /^[A-Za-z0-9+/]+={0,2}$/;
const DECODED_FORMAT = /^(\d+):([0-9a-f]{128})$/;

/**
 * Decode an Auth header strictly. Returns { timestamp, signature } or null.
 * Validate the alphabet and length BEFORE decoding: Buffer.from(x, 'base64') skips bad characters.
 */
function parseAuthHeader(header) {
  if (typeof header !== 'string' || header.length > 512 || header.length % 4 !== 0) return null;
  if (!BASE64_FORMAT.test(header)) return null;
  const decoded = Buffer.from(header, 'base64');
  // Re-encode to reject non-canonical base64 (stray bits in the last character)
  if (decoded.toString('base64') !== header) return null;
  // Split on the FIRST ':' (the regex anchors one digits-only timestamp before it)
  const match = DECODED_FORMAT.exec(decoded.toString('latin1'));
  return match ? { timestamp: match[1], signature: match[2] } : null;
}

/**
 * Verify a MultiSafepay POST notification.
 *
 * signature = hex(HMAC-SHA512(website API key, "<timestamp>:<raw body>")).
 * maxAgeSeconds (optional, 0 = off) rejects old timestamps, like MultiSafepay's SDKs (600 s).
 */
function verifyMultiSafepaySignature(rawBody, authHeader, apiKey, { maxAgeSeconds = 0, now = Date.now() } = {}) {
  const parsed = parseAuthHeader(authHeader);
  if (!parsed) return false;
  const expected = Buffer.from(
    crypto.createHmac('sha512', apiKey).update(`${parsed.timestamp}:`).update(rawBody).digest('hex')
  );
  const received = Buffer.from(parsed.signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return false;
  // The timestamp is signed, so it can be trusted for a freshness check (seconds)
  return !(maxAgeSeconds > 0 && Number(parsed.timestamp) + maxAgeSeconds < Math.floor(now / 1000));
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown');

// The body is the transaction. Every field is untrusted: read through type checks
function handleNotification(body) {
  const status = typeof body.status === 'string' ? body.status : 'unknown';
  const summary = `order ${text(body.order_id)} ${text(body.amount)} ${text(body.currency)}`;
  switch (status) {
    case 'completed':
      // Paid: fulfil the order (once, even if the notification arrives again)
      console.log(`completed: ${summary}`);
      break;
    case 'initialized':
    case 'uncleared':
      console.log(`${status}: ${summary} (waiting for the final status)`);
      break;
    case 'declined':
    case 'cancelled':
    case 'void':
    case 'expired':
      console.log(`${status}: ${summary} (not paid)`);
      break;
    case 'refunded':
    case 'partial_refunded':
      console.log(`${status}: ${summary}`);
      break;
    default:
      console.log(`Unhandled MultiSafepay status: ${status} (${summary})`);
  }
}

function maxAgeFromEnv() {
  const value = process.env.MULTISAFEPAY_MAX_AGE_SECONDS;
  return value && /^\d+$/.test(value) ? Number(value) : 0;
}

// Only POST notifications are signed: set notification_method to POST (GET notifications are not)
app.post('/webhooks/multisafepay', express.raw({ type: '*/*' }), (req, res) => {
  // The website API key (MultiSafepay's SDKs trim it, so stray whitespace doesn't break the HMAC)
  const apiKey = (process.env.MULTISAFEPAY_API_KEY || '').trim();
  if (!apiKey) {
    console.error('MULTISAFEPAY_API_KEY is not set');
    return res.status(500).type('text/plain').send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyMultiSafepaySignature(rawBody, req.headers.auth, apiKey, { maxAgeSeconds: maxAgeFromEnv() })) {
    console.error('MultiSafepay notification signature verification failed');
    return res.status(401).type('text/plain').send('Invalid signature');
  }

  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).type('text/plain').send('Invalid JSON');
  }
  if (!isObject(body)) {
    return res.status(400).type('text/plain').send('Body must be a JSON object');
  }

  // The URL also carries ?transactionid=<order_id>&timestamp=... (unsigned)
  handleNotification(body);

  // Acknowledge with a body of OK, or MultiSafepay resends (3 times, 15 minutes apart)
  res.status(200).type('text/plain').send('OK');
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`MultiSafepay webhook server listening on port ${port}`));
}

module.exports = { app, parseAuthHeader, verifyMultiSafepaySignature, handleNotification };
