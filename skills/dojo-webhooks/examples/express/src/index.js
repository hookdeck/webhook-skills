// Generated with: dojo-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// "sha256=" then the 32 digest bytes as uppercase hex pairs joined by "-" (e.g. sha256=4B-49-F8-...)
const SIGNATURE_FORMAT = /^sha256=[0-9A-F]{2}(?:-[0-9A-F]{2}){31}$/;

/**
 * Verify a Dojo webhook signature.
 *
 * Dojo sends `dojo-signature: sha256=XX-XX-...`, the HMAC-SHA256 of the raw request body bytes keyed
 * with the webhook secret's value (UTF-8), written as uppercase hex byte pairs joined by dashes.
 */
function verifyDojoSignature(rawBody, signatureHeader, secret) {
  // Validate the exact format before comparing
  if (typeof signatureHeader !== 'string' || !SIGNATURE_FORMAT.test(signatureHeader)) return false;
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('hex').toUpperCase();
  const expected = Buffer.from(`sha256=${digest.match(/../g).join('-')}`);
  const received = Buffer.from(signatureHeader);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : 'unknown');

// Every field is untrusted: read through type checks, never assume a shape
function handleEvent(event) {
  const type = event.event;
  const data = isObject(event.data) ? event.data : {};
  switch (type) {
    case 'payment_intent.created':
    case 'payment_intent.status_updated':
      console.log(`${type}: payment intent ${text(data.paymentIntentId)} is ${text(data.paymentStatus)}`);
      break;
    case 'payment_intent.send-receipt': // Note the hyphen
      console.log(`${type}: send a receipt for ${text(data.paymentIntentId)}`);
      break;
    case 'terminal_session.created':
    case 'terminal_session.status_updated':
    case 'terminal_session.signature_verification_required':
    case 'terminal_session.notification':
      // Delivered in order per terminalSessionId
      console.log(`${type}: terminal session ${text(data.terminalSessionId)} state ${text(data.state)}`);
      break;
    default:
      console.log(`Unhandled Dojo event: ${typeof type === 'string' ? type : 'unknown'}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/dojo', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.DOJO_WEBHOOK_SECRET;
  if (!secret) {
    console.error('DOJO_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  // Dojo sends "Dojo-Signature"; Node lowercases header names
  if (!verifyDojoSignature(rawBody, req.headers['dojo-signature'], secret)) {
    console.error('Dojo webhook signature verification failed');
    return res.status(401).send('Invalid signature');
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  if (!isObject(event)) {
    return res.status(400).send('Body must be a JSON object');
  }

  // Dojo retries non-2xx responses up to 12 times: dedupe on the event id
  console.log(`Dojo event ${text(event.id)}`);
  handleEvent(event);

  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Dojo webhook server listening on port ${port}`));
}

module.exports = { app, verifyDojoSignature, handleEvent };
