// Generated with: docuseal-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// X-Docuseal-Signature: <unix seconds>.<64 lowercase hex>
const SIGNATURE_HEADER_FORMAT = /^(\d+)\.([0-9a-f]{64})$/;

/**
 * Optional timestamp window, read from DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS.
 * Unset or 0 = no window (the default). A positive whole number of seconds rejects timestamps
 * further than that from now. DocuSeal's sample uses 300 (5 minutes); leave it off (or wide)
 * behind Hookdeck, whose retries and replays resend the original timestamp.
 */
function toleranceFromEnv() {
  const value = process.env.DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS;
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 0;
}

/**
 * Verify a DocuSeal webhook signature (HMAC mode).
 *
 * DocuSeal sends `X-Docuseal-Signature: <timestamp>.<hex>`, where hex is the HMAC-SHA256 of
 * `<timestamp>.<raw body>`, keyed with the whole whsec_... secret as UTF-8 (prefix included,
 * not base64-decoded). toleranceSeconds > 0 also rejects timestamps further than that from
 * nowSeconds; 0 (the default) skips the check. Returns { valid, error }.
 */
function verifyDocusealSignature(
  rawBody,
  header,
  secret,
  { toleranceSeconds = 0, nowSeconds = Math.floor(Date.now() / 1000) } = {}
) {
  if (typeof header !== 'string' || header === '') return { valid: false, error: 'Missing signature header' };
  // Validate the format first: digits-only timestamp, then exactly 64 lowercase hex characters
  const match = SIGNATURE_HEADER_FORMAT.exec(header);
  if (!match) return { valid: false, error: 'Malformed signature header' };
  const [, timestamp, signature] = match;

  const expected = Buffer.from(
    crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}.`, 'utf8')
      .update(rawBody)
      .digest('hex')
  );
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  // The timestamp is signed, so it can be trusted once the HMAC matches
  if (toleranceSeconds > 0 && Math.abs(nowSeconds - Number(timestamp)) > toleranceSeconds) {
    return { valid: false, error: 'Timestamp outside the tolerance window' };
  }
  return { valid: true };
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value) => (typeof value === 'string' ? value : undefined);
const idOf = (value) => (typeof value === 'number' || typeof value === 'string' ? value : 'unknown');

// Every body is { event_type, timestamp, data }; data is a submitter, a submission or a template
function handleEvent(eventType, data) {
  switch (eventType) {
    case 'form.viewed':
    case 'form.started':
    case 'form.completed':
    case 'form.declined': {
      // data is the submitter (one signing party)
      const email = str(data.email) || 'unknown';
      const submissionId = idOf(data.submission_id);
      let detail = '';
      if (eventType === 'form.declined' && str(data.decline_reason)) detail = `: ${data.decline_reason}`;
      if (eventType === 'form.completed' && Array.isArray(data.documents)) {
        detail = ` (${data.documents.length} document(s))`;
      }
      console.log(`${eventType}: submitter ${idOf(data.id)} <${email}> on submission ${submissionId}${detail}`);
      break;
    }
    case 'submission.created':
    case 'submission.completed':
    case 'submission.expired':
    case 'submission.archived': {
      const status = str(data.status);
      console.log(`${eventType}: submission ${idOf(data.id)}${status ? ` (${status})` : ''}`);
      break;
    }
    case 'template.created':
    case 'template.updated':
    case 'template.archived': {
      const name = str(data.name) || 'unknown';
      console.log(`${eventType}: template ${idOf(data.id)} "${name}"`);
      break;
    }
    default:
      console.log(`Unhandled DocuSeal event: ${eventType}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/docuseal', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.DOCUSEAL_WEBHOOK_SECRET;
  if (!secret) {
    console.error('DOCUSEAL_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const result = verifyDocusealSignature(rawBody, req.headers['x-docuseal-signature'], secret, {
    toleranceSeconds: toleranceFromEnv(),
  });
  if (!result.valid) {
    console.error(`DocuSeal webhook signature verification failed: ${result.error}`);
    return res.status(401).send('Invalid signature');
  }

  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  if (!isObject(body) || typeof body.event_type !== 'string' || !isObject(body.data)) {
    return res.status(400).send('Expected { event_type, timestamp, data }');
  }

  // Retries reuse the event's timestamp: event_type + data.id + timestamp makes a dedupe key
  console.log(`DocuSeal event ${body.event_type}:${idOf(body.data.id)}:${str(body.timestamp) || ''}`);
  handleEvent(body.event_type, body.data);

  // Respond 2xx quickly; failed deliveries (4xx/5xx) are retried
  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`DocuSeal webhook server listening on port ${port}`));
}

module.exports = { app, verifyDocusealSignature, toleranceFromEnv, handleEvent };
