// Generated with: pandadoc-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Hex HMAC-SHA256: 64 hex characters (PandaDoc sends lowercase)
const SIGNATURE_FORMAT = /^[0-9a-fA-F]{64}$/;

/**
 * Verify a PandaDoc webhook signature.
 *
 * PandaDoc appends `?signature=<hex>` to the webhook URL: the hex HMAC-SHA256 of the raw request
 * body bytes, keyed with the subscription's shared key (UTF-8). There is no signature header.
 * `signatures` is every value of the `signature` query parameter: exactly one is accepted.
 */
function verifyPandaDocSignature(rawBody, signatures, sharedKey) {
  if (!Array.isArray(signatures) || signatures.length !== 1) return false; // missing or repeated
  const [signature] = signatures;
  if (typeof signature !== 'string' || !SIGNATURE_FORMAT.test(signature)) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', sharedKey).update(rawBody).digest('hex'));
  const received = Buffer.from(signature.toLowerCase());
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

// Every value of the `signature` query parameter, read from the URL itself
function signatureParams(originalUrl) {
  return new URL(originalUrl, 'http://localhost').searchParams.getAll('signature');
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : 'unknown');

// Every field is untrusted: read through type checks, never assume a shape
function handleEvent(item) {
  const event = text(item.event);
  const data = isObject(item.data) ? item.data : {};
  const id = text(data.id);
  switch (event) {
    case 'document_state_changed':
      console.log(`${event}: document ${id} is now ${text(data.status)}`);
      break;
    case 'recipient_completed': {
      const by = isObject(data.action_by) ? text(data.action_by.email) : 'unknown';
      console.log(`${event}: ${by} completed document ${id}`);
      break;
    }
    case 'document_completed_pdf_ready':
      // Download the signed PDF with the Download Protected Document endpoint
      console.log(`${event}: PDF ready for document ${id}`);
      break;
    case 'document_updated':
    case 'document_deleted':
      console.log(`${event}: document ${id}`);
      break;
    case 'document_creation_failed': {
      const detail = isObject(data.error) ? text(data.error.detail) : 'unknown';
      console.log(`${event}: document ${id} failed: ${detail}`);
      break;
    }
    default:
      console.log(`Unhandled PandaDoc event: ${event}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/pandadoc', express.raw({ type: '*/*' }), (req, res) => {
  const sharedKey = process.env.PANDADOC_WEBHOOK_KEY;
  if (!sharedKey) {
    console.error('PANDADOC_WEBHOOK_KEY is not set');
    return res.status(500).send('Webhook key not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  // The signature is in the query string (?signature=...), not a header
  if (!verifyPandaDocSignature(rawBody, signatureParams(req.originalUrl), sharedKey)) {
    console.error('PandaDoc webhook signature verification failed');
    // Never answer 410: PandaDoc deactivates the subscription on a 410
    return res.status(401).send('Invalid signature');
  }

  let events;
  try {
    events = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  // The body is a JSON array: one delivery can carry several events
  if (!Array.isArray(events)) {
    return res.status(400).send('Body must be a JSON array');
  }

  // Dedupe on X-PandaDoc-Webhook-Event-Id (the same on a manual resend from Webhooks History)
  const deliveryId = req.headers['x-pandadoc-webhook-event-id'];
  console.log(`PandaDoc delivery ${typeof deliveryId === 'string' ? deliveryId : '(no id)'}: ${events.length} event(s)`);
  for (const item of events) {
    if (isObject(item)) handleEvent(item);
  }

  // Respond within 20 seconds; any status below 400 counts as delivered
  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`PandaDoc webhook server listening on port ${port}`));
}

module.exports = { app, verifyPandaDocSignature, signatureParams, handleEvent };
