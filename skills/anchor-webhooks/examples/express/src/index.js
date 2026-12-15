// Generated with: anchor-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Standard base64 of the 40-character hex digest: 54 characters plus "=="
const SIGNATURE_FORMAT = /^[A-Za-z0-9+/]{54}==$/;

/**
 * Verify an Anchor webhook signature.
 *
 * Anchor sends `x-anchor-signature`: base64 of the lowercase HEX TEXT of the HMAC-SHA1 of the raw
 * request body bytes, keyed with the webhook's token (UTF-8). Not base64 of the raw digest bytes.
 */
function verifyAnchorSignature(rawBody, signatureHeader, token) {
  // Validate the exact format before comparing
  if (typeof signatureHeader !== 'string' || !SIGNATURE_FORMAT.test(signatureHeader)) return false;
  const hex = crypto.createHmac('sha1', token).update(rawBody).digest('hex');
  const expected = Buffer.from(Buffer.from(hex, 'utf8').toString('base64'));
  const received = Buffer.from(signatureHeader);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

const ACCOUNT_EVENTS = new Set(['account.opened', 'account.closed', 'account.frozen', 'account.unfrozen']);
const INCOMING_EVENTS = new Set([
  'payin.received',
  'payment.received',
  'payment.settled',
  'nip.inbound.received',
  'nip.inbound.completed',
  'nip.incomingTransfer.received',
]);
const TRANSFER_EVENTS = new Set([
  'nip.transfer.initiated',
  'nip.transfer.successful',
  'nip.transfer.failed',
  'nip.transfer.reversed',
  'book.transfer.initiated',
  'book.transfer.successful',
  'book.transfer.failed',
]);

// JSON:API references to the related resources, e.g. "payIn=PayIn:1731..."
function describeRelationships(data) {
  if (!isObject(data.relationships)) return '';
  const refs = Object.entries(data.relationships)
    .filter(([, rel]) => isObject(rel) && isObject(rel.data))
    .filter(([, rel]) => typeof rel.data.type === 'string' && typeof rel.data.id === 'string')
    .map(([name, rel]) => `${name}=${rel.data.type}:${rel.data.id}`);
  return refs.length ? ` (${refs.join(', ')})` : '';
}

// Every field is untrusted: read through type checks, never assume a shape
function handleEvent(data) {
  const type = typeof data.type === 'string' ? data.type : 'unknown';
  const related = describeRelationships(data);
  if (ACCOUNT_EVENTS.has(type)) {
    console.log(`${type}: account event${related}`);
  } else if (INCOMING_EVENTS.has(type)) {
    // payment.settled / nip.inbound.completed mean the money is in the deposit account
    console.log(`${type}: incoming money${related}`);
  } else if (TRANSFER_EVENTS.has(type)) {
    console.log(`${type}: transfer update${related}`);
  } else if (type.startsWith('customer.')) {
    console.log(`${type}: customer update${related}`);
  } else {
    console.log(`Unhandled Anchor event: ${type}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/anchor', express.raw({ type: '*/*' }), (req, res) => {
  const token = process.env.ANCHOR_WEBHOOK_SECRET;
  if (!token) {
    console.error('ANCHOR_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyAnchorSignature(rawBody, req.headers['x-anchor-signature'], token)) {
    console.error('Anchor webhook signature verification failed');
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

  // JSON:API: the event is body.data (id, type, attributes, relationships); body.included holds
  // the related resources when the webhook has Support Included on
  const data = isObject(body.data) ? body.data : {};
  // AtLeastOnce webhooks are retried: dedupe on the event id
  console.log(`Anchor event ${typeof data.id === 'string' ? data.id : '(no id)'}`);
  handleEvent(data);

  // Anchor treats 200 as success: answer 200 (not 202/204), quickly
  res.status(200).json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Anchor webhook server listening on port ${port}`));
}

module.exports = { app, verifyAnchorSignature, handleEvent };
