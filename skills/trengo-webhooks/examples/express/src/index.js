// Generated with: trengo-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Trengo-Signature: <unix seconds>;<64 lowercase hex>
const SIGNATURE_HEADER_FORMAT = /^(\d+);([0-9a-f]{64})$/;
const WEBHOOK_TYPE_FORMAT = /^[A-Z][A-Z0-9_]*$/;

/**
 * Verify a Trengo webhook signature.
 *
 * Trengo sends `Trengo-Signature: <timestamp>;<hex>`, where hex is the lowercase hex
 * HMAC-SHA256 of `<timestamp>.<raw body>`, keyed with the webhook's signing secret (UTF-8).
 * Returns { valid, error }.
 */
function verifyTrengoSignature(rawBody, header, signingSecret) {
  if (typeof header !== 'string' || header === '') return { valid: false, error: 'Missing Trengo-Signature header' };
  // Validate the format first: digits-only timestamp, then exactly 64 lowercase hex characters
  const match = SIGNATURE_HEADER_FORMAT.exec(header);
  if (!match) return { valid: false, error: 'Malformed Trengo-Signature header' };
  const [, timestamp, signature] = match;

  const expected = Buffer.from(
    crypto.createHmac('sha256', signingSecret).update(`${timestamp}.`, 'utf8').update(rawBody).digest('hex')
  );
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  return { valid: true };
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Parse the body by content type. Trengo posts application/x-www-form-urlencoded; JSON is accepted
 * too. Form fields stay flat: nested fields keep their bracketed names (e.g. "referral[source_type]").
 * Returns the fields object, or null when the body can't be parsed.
 */
function parseBody(rawBody, contentType) {
  const mediaType = String(contentType || '').split(';')[0].trim().toLowerCase();
  const text = rawBody.toString('utf8');
  if (mediaType === 'application/x-www-form-urlencoded') {
    return Object.fromEntries(new URLSearchParams(text));
  }
  if (mediaType === 'application/json') {
    try {
      const parsed = JSON.parse(text);
      return isObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

const val = (value) => (typeof value === 'string' || typeof value === 'number' ? value : 'unknown');

// Each Trengo webhook has ONE type, chosen when it is created. Only the WHATSAPP_* payloads carry
// it in a `type` field, so this example also reads it from a `type` query parameter that you add to
// each webhook's URL, e.g. https://example.com/webhooks/trengo?type=INBOUND
function handleEvent(type, fields) {
  switch (type) {
    case 'INBOUND':
    case 'OUTBOUND':
      console.log(`${type} message ${val(fields.message_id)} on ticket ${val(fields.ticket_id)} (channel ${val(fields.channel_id)})`);
      break;
    case 'NOTE':
      console.log(`NOTE ${val(fields.message_id)} on ticket ${val(fields.ticket_id)} by ${val(fields.user_name)}`);
      break;
    case 'TICKET_CREATED':
    case 'TICKET_CLOSED':
    case 'TICKET_MARKED_AS_SPAM':
    case 'TICKET_UNMARKED_AS_SPAM':
      console.log(`${type}: ticket ${val(fields.ticket_id)}`);
      break;
    case 'TICKET_REOPENED':
      console.log(`TICKET_REOPENED: ticket ${val(fields.ticket_id)} is ${val(fields.status)}`);
      break;
    case 'TICKET_ASSIGNED':
      console.log(`TICKET_ASSIGNED: ticket ${val(fields.ticket_id)} to ${val(fields.assigned_to)}`);
      break;
    case 'TICKET_MERGED':
      console.log(`TICKET_MERGED: ticket ${val(fields.merged_and_deleted_ticket_id)} into ${val(fields.ticket_id)}`);
      break;
    case 'TICKET_LABEL_ADDED':
    case 'TICKET_LABEL_DELETED':
      console.log(`${type}: label "${val(fields.label_name)}" on ticket ${val(fields.ticket_id)}`);
      break;
    case 'VOICE_CALL_STARTED':
    case 'VOICE_CALL_ENDED':
    case 'VOICE_CALL_RECORDED':
    case 'VOICE_CALL_MISSED':
      console.log(`${type}: ticket ${val(fields.ticket_id)} from ${val(fields.from)} to ${val(fields.to)}`);
      break;
    case 'WHATSAPP_MESSAGE_DELIVERY_FAILED':
    case 'WHATSAPP_MESSAGE_READ':
      console.log(`${type}: message ${val(fields.message_id)} on ticket ${val(fields.ticket_id)}`);
      break;
    case 'CONTACT_CREATED':
    case 'CONTACT_UPDATED':
    case 'CONTACT_DELETED':
      console.log(`${type}: contact ${val(fields.contact_id)}`);
      break;
    default:
      console.log(`Unhandled Trengo webhook type: ${type || '(unknown)'}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/trengo', express.raw({ type: '*/*' }), (req, res) => {
  const signingSecret = process.env.TRENGO_SIGNING_SECRET;
  if (!signingSecret) {
    console.error('TRENGO_SIGNING_SECRET is not set');
    return res.status(500).send('Signing secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const result = verifyTrengoSignature(rawBody, req.headers['trengo-signature'], signingSecret);
  if (!result.valid) {
    console.error(`Trengo webhook signature verification failed: ${result.error}`);
    return res.status(401).send('Invalid signature');
  }

  // Parse only after verification, according to the content type
  const fields = parseBody(rawBody, req.headers['content-type']);
  if (!fields) {
    return res.status(400).send('Expected a form-encoded or JSON object body');
  }

  // The body's `type` (WHATSAPP_* webhooks) wins over the URL's ?type= label
  const candidates = [fields.type, req.query.type];
  const type = candidates.find((t) => typeof t === 'string' && WEBHOOK_TYPE_FORMAT.test(t));
  handleEvent(type, fields);

  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Trengo webhook server listening on port ${port}`));
}

module.exports = { app, verifyTrengoSignature, parseBody, handleEvent };
