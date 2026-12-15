// Generated with: finix-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

const TIMESTAMP_FORMAT = /^\d+$/;
const SIG_FORMAT = /^[0-9a-fA-F]{64}$/;
// Finix recommends rejecting events whose timestamp is more than 5 minutes old
const TOLERANCE_SECONDS = 300;

/**
 * Parse `Finix-Signature: timestamp=<epoch seconds>, sig=<hex>`.
 * Returns { timestamp, sigs } or null. Finix's docs say to accept the event if ANY provided
 * signature matches, so every `sig=` entry is collected.
 */
function parseFinixSignature(header) {
  if (typeof header !== 'string' || header === '') return null;
  let timestamp = null;
  const sigs = [];
  for (const part of header.split(',')) {
    const pair = part.replace(/^[ \t]+|[ \t]+$/g, '');
    const eq = pair.indexOf('=');
    if (eq === -1) return null;
    const key = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    if (key === 'timestamp') {
      if (timestamp !== null || !TIMESTAMP_FORMAT.test(value)) return null;
      timestamp = value;
    } else if (key === 'sig') {
      if (!SIG_FORMAT.test(value)) return null;
      sigs.push(value.toLowerCase()); // Finix: compare case-insensitively
    } else {
      return null;
    }
  }
  return timestamp !== null && sigs.length > 0 ? { timestamp, sigs } : null;
}

/**
 * Verify a Finix webhook signature: hex HMAC-SHA256 of `<timestamp>:<raw body>`, keyed with
 * the webhook's signing key as UTF-8 text (not hex-decoded). Returns { valid, error }.
 */
function verifyFinixSignature(rawBody, header, signingKey, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof header !== 'string' || header === '') return { valid: false, error: 'Missing Finix-Signature header' };
  const parsed = parseFinixSignature(header);
  if (!parsed) return { valid: false, error: 'Malformed Finix-Signature header' };

  const expected = Buffer.from(
    crypto.createHmac('sha256', signingKey).update(`${parsed.timestamp}:`, 'utf8').update(rawBody).digest('hex')
  );
  const matched = parsed.sigs.some((sig) => {
    const received = Buffer.from(sig);
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  });
  if (!matched) return { valid: false, error: 'Signature mismatch' };

  // The timestamp is signed, so it can be trusted once a signature matches
  if (Math.abs(nowSeconds - Number(parsed.timestamp)) > TOLERANCE_SECONDS) {
    return { valid: false, error: 'Timestamp outside the tolerance window' };
  }
  return { valid: true };
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value) => (typeof value === 'string' ? value : undefined);

// The resource is in _embedded under its plural name (e.g. _embedded.transfers[0])
function embeddedResource(body) {
  if (!isObject(body._embedded)) return {};
  for (const value of Object.values(body._embedded)) {
    if (Array.isArray(value) && isObject(value[0])) return value[0];
  }
  return {};
}

// Finix events are identified by entity + type, e.g. entity "transfer", type "created"
function handleEvent(body) {
  const event = `${body.entity}.${body.type}`;
  const resource = embeddedResource(body);
  const id = str(resource.id) || 'unknown';
  switch (event) {
    case 'transfer.created':
    case 'transfer.updated': {
      const amount = typeof resource.amount === 'number' ? resource.amount : 'unknown';
      const currency = str(resource.currency);
      const state = str(resource.state) || 'unknown';
      console.log(`${event}: transfer ${id} for ${amount}${currency ? ` ${currency}` : ''} is ${state}`);
      break;
    }
    case 'authorization.created':
    case 'authorization.updated':
      console.log(`${event}: authorization ${id} is ${str(resource.state) || 'unknown'}`);
      break;
    case 'dispute.created':
    case 'dispute.updated':
      console.log(`${event}: dispute ${id} is ${str(resource.state) || 'unknown'}`);
      break;
    case 'merchant.created':
    case 'merchant.updated':
    case 'merchant.underwritten':
      console.log(`${event}: merchant ${id} onboarding_state ${str(resource.onboarding_state) || 'unknown'}`);
      break;
    default:
      console.log(`Unhandled Finix event: ${event}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/finix', express.raw({ type: '*/*' }), (req, res) => {
  const signingKey = process.env.FINIX_WEBHOOK_SECRET;
  if (!signingKey) {
    console.error('FINIX_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook signing key not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const header = req.headers['finix-signature'];

  // When a webhook is created through the API, Finix sends an empty test event and only enables
  // the webhook if it gets a 2xx. Acknowledge an empty, unsigned body without processing anything.
  if (rawBody.length === 0 && header === undefined) {
    console.log('Finix webhook validation request acknowledged');
    return res.json({ received: true });
  }

  const result = verifyFinixSignature(rawBody, header, signingKey);
  if (!result.valid) {
    console.error(`Finix webhook signature verification failed: ${result.error}`);
    return res.status(401).send('Invalid signature');
  }
  if (rawBody.length === 0) return res.json({ received: true });

  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  if (!isObject(body) || typeof body.entity !== 'string' || typeof body.type !== 'string') {
    return res.status(400).send('Expected an event with entity and type');
  }

  // Every event has a unique id (event_...): use it to skip duplicates
  console.log(`Finix event ${str(body.id) || '(no id)'}`);
  handleEvent(body);

  // Any 2xx stops retries; do slow work asynchronously
  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Finix webhook server listening on port ${port}`));
}

module.exports = { app, verifyFinixSignature, parseFinixSignature, handleEvent, TOLERANCE_SECONDS };
