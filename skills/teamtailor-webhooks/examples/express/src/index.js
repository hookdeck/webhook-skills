// Generated with: teamtailor-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// TT-Signature (signature version v2) is standard base64 of "t=<timestamp>,v2=<64 lowercase hex>"
const BASE64_FORMAT = /^[A-Za-z0-9+/]+={0,2}$/;
const DECODED_FORMAT = /^t=(\d+),v2=([0-9a-f]{64})$/;

/**
 * Decode a TT-Signature header strictly. Returns { timestamp, signature } or null.
 * Validate the alphabet and length BEFORE decoding: Buffer.from(x, 'base64') skips bad characters.
 */
function parseTeamtailorSignature(header) {
  if (typeof header !== 'string' || header.length > 256 || header.length % 4 !== 0) return null;
  if (!BASE64_FORMAT.test(header)) return null;
  const decoded = Buffer.from(header, 'base64');
  // Re-encode to reject non-canonical base64 (stray bits in the last character)
  if (decoded.toString('base64') !== header) return null;
  const match = DECODED_FORMAT.exec(decoded.toString('latin1'));
  return match ? { timestamp: match[1], signature: match[2] } : null;
}

/**
 * Verify a Teamtailor company webhook signature (v2).
 *
 * v2 = hex(HMAC-SHA256(signature key, "<t>.<raw body>")), keyed with the webhook's signature key
 * as UTF-8. The deprecated v1 scheme (an HMAC of the resource id only) is not accepted.
 */
function verifyTeamtailorSignature(rawBody, signatureHeader, signatureKey) {
  const parsed = parseTeamtailorSignature(signatureHeader);
  if (!parsed) return false;
  const expected = Buffer.from(
    crypto.createHmac('sha256', signatureKey).update(`${parsed.timestamp}.`).update(rawBody).digest('hex')
  );
  const received = Buffer.from(parsed.signature);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown');

// Every field of the body is untrusted: read through type checks, never assume a shape
function handleEvent(payload) {
  const event = typeof payload.event_name === 'string' ? payload.event_name : '(none)';
  const data = isObject(payload.data) ? payload.data : {};
  const attributes = isObject(data.attributes) ? data.attributes : {};
  switch (event) {
    case 'candidate.create':
    case 'candidate.update':
      console.log(`${event}: candidate ${text(data.id)} ${text(attributes.email)}`);
      break;
    case 'job.create':
    case 'job.update':
      console.log(`${event}: job ${text(data.id)} "${text(attributes.title)}" (${text(attributes.status)})`);
      break;
    case 'job_application.create':
    case 'job_application.update':
      // Respect transparent_recruiting_visible_at before telling a candidate about a rejection
      console.log(`${event}: job application ${text(data.id)}`);
      break;
    case 'candidate.destroy':
    case 'job.destroy':
    case 'job_application.destroy':
      console.log(`${event}: ${text(data.type)} ${text(data.id)} deleted`);
      break;
    case 'audit_event.create':
      // Audit event fields sit directly in payload, with snake_case keys
      console.log(
        `audit_event.create: ${text(payload.action)} ${text(payload.source_type)} ${text(payload.source_id)} by ${text(payload.actor_label)}`
      );
      break;
    default:
      console.log(`Unhandled Teamtailor event: ${event}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/teamtailor', express.raw({ type: '*/*' }), (req, res) => {
  const signatureKey = process.env.TEAMTAILOR_WEBHOOK_SECRET;
  if (!signatureKey) {
    console.error('TEAMTAILOR_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyTeamtailorSignature(rawBody, req.headers['tt-signature'], signatureKey)) {
    // v1 signatures land here too: set the webhook's signature version to v2
    console.error('Teamtailor webhook signature verification failed');
    return res.status(401).send('Invalid signature');
  }

  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  if (!isObject(body) || !isObject(body.payload)) {
    return res.status(400).send('Body must be a JSON object with a payload object');
  }

  handleEvent(body.payload);

  // Teamtailor doesn't retry failed deliveries: answer fast, do slow work async
  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Teamtailor webhook server listening on port ${port}`));
}

module.exports = { app, parseTeamtailorSignature, verifyTeamtailorSignature, handleEvent };
