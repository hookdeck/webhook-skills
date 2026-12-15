// Generated with: paycor-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// paycor-signature is the standard (padded) base64 of a 32-byte digest: 43 characters plus "="
const SIGNATURE_FORMAT = /^[A-Za-z0-9+/]{43}=$/;
// The Date header is signed as-is (e.g. "Tue, 15 Dec 2026 10:00:00 GMT"): printable ASCII only
const DATE_FORMAT = /^[\x20-\x7e]{1,100}$/;

/**
 * Verify a Paycor event notification.
 *
 * paycor-signature = base64(HMAC-SHA256(Event Secret, <Event Notification URL> + <raw body> + <Date header>)),
 * concatenated with no separators. The URL is the one set in AppCreator, exactly.
 */
function verifyPaycorSignature({ rawBody, signature, date, notificationUrl, secret }) {
  // Validate the format first: Buffer.from(x, 'base64') silently drops bad characters
  if (typeof signature !== 'string' || !SIGNATURE_FORMAT.test(signature)) {
    return { valid: false, error: 'Missing or malformed paycor-signature' };
  }
  if (typeof date !== 'string' || !DATE_FORMAT.test(date)) {
    return { valid: false, error: 'Missing or malformed Date header' };
  }
  const expected = Buffer.from(
    crypto.createHmac('sha256', secret).update(notificationUrl).update(rawBody).update(date).digest('base64')
  );
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  return { valid: true };
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown');

// Notifications say WHAT changed (EventType, ItemId, Resource.Url); fetch the data from the Paycor API.
// Every field is untrusted.
function handleEvent(body) {
  const resource = isObject(body.Resource) ? body.Resource : {};
  const eventType = text(body.EventType);
  switch (body.EventType) {
    case 'Employee.Created':
    case 'Employee.Modified':
    case 'Employee.Deleted':
    case 'Employee.Activation':
    case 'Employee.Deactivation':
      console.log(`${eventType}: employee ${text(body.ItemId)} in legal entity ${text(body.LegalEntityId)}`);
      break;
    case 'Payroll.Payrun.Distributed':
      console.log(`${eventType}: fetch ${text(resource.Url)}`);
      break;
    case 'LegalEntity.Activation':
    case 'LegalEntity.Deactivation':
    case 'LegalEntity.Onboarding':
    case 'LegalEntity.Offboarding':
      console.log(`${eventType}: legal entity ${text(body.LegalEntityId)}`);
      break;
    default:
      console.log(`Unhandled Paycor event: ${eventType} (${text(resource.Url)})`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/paycor', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.PAYCOR_EVENT_SECRET;
  // The URL comes from configuration, NOT from Host / X-Forwarded-* headers: proxies and tunnels
  // rewrite those, and the signed URL is the Event Notification URL set in AppCreator, byte for byte
  const notificationUrl = process.env.PAYCOR_NOTIFICATION_URL;
  if (!secret || !notificationUrl) {
    console.error('PAYCOR_EVENT_SECRET and PAYCOR_NOTIFICATION_URL must be set');
    return res.status(500).send('Webhook verification not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const result = verifyPaycorSignature({
    rawBody,
    signature: req.headers['paycor-signature'],
    date: req.headers['date'],
    notificationUrl,
    secret,
  });
  if (!result.valid) {
    console.error(`Paycor notification verification failed: ${result.error}`);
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

  // EventId identifies the event: use it as the idempotency key
  console.log(`Paycor event ${text(body.EventId)}`);
  handleEvent(body);

  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Paycor webhook server listening on port ${port}`));
}

module.exports = { app, verifyPaycorSignature, handleEvent };
