// Generated with: zonos-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// zonos-signature: "timestamp=<epoch ms>,hmac=<base64>" (tolerate one space after the comma).
// The hmac is standard padded base64 of a 32-byte digest: 43 characters plus "="
const SIGNATURE_FORMAT = /^timestamp=(\d+), ?hmac=([A-Za-z0-9+/]{43}=)$/;
const TYPE_FORMAT = /^[A-Z][A-Z_]*$/;

/**
 * Verify a Zonos webhook signature.
 *
 * The hmac is base64(HMAC-SHA256(secret, raw body)), keyed with the secret returned when the
 * webhook was created (as UTF-8). The timestamp is NOT part of the signed content.
 */
function verifyZonosSignature(rawBody, signatureHeader, secret) {
  if (typeof signatureHeader !== 'string') return false;
  // Validate the format first: Buffer.from(x, 'base64') silently drops bad characters
  const match = SIGNATURE_FORMAT.exec(signatureHeader);
  if (!match) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('base64'));
  const received = Buffer.from(match[2]);
  // Compare the base64 strings exactly (keep the "=" padding)
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : 'unknown');

/**
 * Name the webhook type. Shipment, order modification and order return bodies carry a signed
 * `eventType`. Order bodies (ORDER_CREATED, ORDER_STATUS_CHANGED, ORDER_CANCELED) are the Order
 * itself with no type, so give each order webhook its own URL, e.g. /webhooks/zonos?type=ORDER_CREATED
 * (the query string is not signed).
 */
function webhookType(body, queryType) {
  if (typeof body.eventType === 'string' && TYPE_FORMAT.test(body.eventType)) return body.eventType;
  if (typeof queryType === 'string' && TYPE_FORMAT.test(queryType)) return queryType;
  return null;
}

// Every field of the body is untrusted: read through type checks, never assume a shape
function handleEvent(type, body) {
  switch (type) {
    case 'ORDER_CREATED':
    case 'ORDER_STATUS_CHANGED':
    case 'ORDER_CANCELED':
      console.log(`${type}: order ${text(body.id)} #${text(body.accountOrderNumber)} (${text(body.status)})`);
      break;
    case 'ORDER_MODIFICATION_CREATED':
    case 'ORDER_MODIFICATION_STATUS_CHANGED':
    case 'ORDER_MODIFICATION_COMMITTED':
      // Only the ID is sent: query orderModification through the GraphQL API for details
      console.log(`${type}: modification ${text(body.orderModificationId)}`);
      break;
    case 'ORDER_RETURN_CREATED':
    case 'ORDER_RETURN_STATUS_CHANGED':
    case 'ORDER_RETURN_COMPLETED':
      // Only the ID is sent: query orderReturn through the GraphQL API for details
      console.log(`${type}: return ${text(body.orderReturnId)}`);
      break;
    case 'SHIPMENT_CREATED':
    case 'SHIPMENT_CANCELED': {
      const tracking = isObject(body.tracking) ? body.tracking : {};
      console.log(`${type}: shipment ${text(body.id)} tracking ${text(tracking.number)}`);
      break;
    }
    case null:
      console.log(
        `Zonos webhook without a type (id ${text(body.id)}); add ?type=<WebhookType> to its URL`
      );
      break;
    default:
      console.log(`Unhandled Zonos webhook type: ${type}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/zonos', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.ZONOS_WEBHOOK_SECRET;
  if (!secret) {
    console.error('ZONOS_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyZonosSignature(rawBody, req.headers['zonos-signature'], secret)) {
    console.error('Zonos webhook signature verification failed');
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

  handleEvent(webhookType(body, req.query.type), body);

  // Answer quickly with a 2xx and do slow work asynchronously
  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Zonos webhook server listening on port ${port}`));
}

module.exports = { app, verifyZonosSignature, webhookType, handleEvent };
