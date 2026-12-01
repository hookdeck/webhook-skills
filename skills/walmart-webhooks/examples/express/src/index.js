// Generated with: walmart-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config();
const express = require('express');
const crypto = require('crypto');

// Walmart Marketplace notifications are NOT signed.
//
// Walmart sends no payload signature. Each subscription can carry optional
// `authDetails`, and Walmart sends the credential you chose in the header you
// named as `authHeaderName` (Walmart's examples use `Authorization`):
//   - BASIC_AUTH: the Base64 of `userName:password`. Walmart's supplier docs
//     show it as `Basic <base64(username:password)>`; the Marketplace reference
//     says only "the Base64-encoded userName:password", so both forms are accepted.
//   - OAUTH: `Bearer <access_token>`, a token Walmart first gets from your own
//     authUrl. Check it against the tokens your token endpoint issued.
//   - HMAC: an HMAC-SHA256 keyed with your clientSecret. Walmart doesn't publish
//     its encoding or exact signed bytes, so it isn't implemented here.
// A subscription without authDetails arrives with no credential at all.
//
// This handler checks BASIC_AUTH, the method in Walmart's subscription examples.

const authHeaderName = () => (process.env.WALMART_AUTH_HEADER || 'authorization').toLowerCase();
const username = () => process.env.WALMART_WEBHOOK_USERNAME || '';
const password = () => process.env.WALMART_WEBHOOK_PASSWORD || '';

const app = express();

function safeEqual(a, b) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/**
 * Check the BASIC_AUTH credential Walmart sends in the authHeaderName header.
 *
 * @param {string|undefined} headerValue - value of the authHeaderName header
 * @param {string} user - the userName set in the subscription's authDetails
 * @param {string} pass - the password set in the subscription's authDetails
 * @returns {boolean|null} null when credentials aren't configured (fail closed)
 */
function verifyWalmartBasicAuth(headerValue, user, pass) {
  if (!user || !pass) return null;
  if (typeof headerValue !== 'string' || headerValue === '') return false;
  const expected = Buffer.from(`${user}:${pass}`).toString('base64');
  const value = headerValue.replace(/^basic\s+/i, '').trim();
  return safeEqual(value, expected);
}

/**
 * The type Walmart puts in `source.eventType`, plus the sub-type that some events
 * carry: ORDER_UPDATES (payload.meta.subEventType in Walmart's examples,
 * payload.subEventType in its prose), SELLER_PERFORMANCE_NOTIFICATIONS
 * (payload.notificationType) and MCS returns (payload.header.eventName).
 */
function describeEvent(body) {
  const source = body && typeof body.source === 'object' ? body.source : {};
  const payload = body && typeof body.payload === 'object' && body.payload ? body.payload : {};
  const subType =
    (payload.meta && payload.meta.subEventType) ||
    payload.subEventType ||
    payload.notificationType ||
    (payload.header && payload.header.eventName) ||
    null;
  return {
    eventType: source.eventType || null,
    eventId: source.eventId || null,
    eventTime: source.eventTime || null,
    subType,
    // Walmart says to dedupe on eventId, but its examples reuse one eventId
    // across different events, so key on the type and sub-type as well.
    dedupeKey: [source.eventId, source.eventType, subType].filter(Boolean).join(':'),
    payload,
  };
}

app.post('/webhooks/walmart', express.raw({ type: '*/*' }), (req, res) => {
  const ok = verifyWalmartBasicAuth(req.headers[authHeaderName()], username(), password());
  if (ok === null) {
    console.error('WALMART_WEBHOOK_USERNAME / WALMART_WEBHOOK_PASSWORD not set');
    return res.status(500).send('Webhook credentials not configured');
  }
  if (!ok) {
    return res.status(401).send('Invalid credentials');
  }

  let body;
  try {
    body = JSON.parse(req.body.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }

  const event = describeEvent(body);
  if (!event.eventType) {
    return res.status(400).send('Missing source.eventType');
  }

  // Your code: skip the event if event.dedupeKey was already processed, store
  // the body durably, then return 2xx. Walmart times out after 3 seconds.
  console.log(`Received ${event.eventType}${event.subType ? `/${event.subType}` : ''} (${event.eventId})`);

  switch (event.eventType) {
    case 'ORDER_UPDATES':
      // subType: PO_CREATED, PO_LINE_AUTOCANCELLED, INTENT_TO_CANCEL or FRAUD_CANCEL
      // Your code: queue fulfilment or cancellation for event.payload.order
      break;
    case 'PO_CREATED':
    case 'PO_LINE_AUTOCANCELLED':
    case 'INTENT_TO_CANCEL':
      // Legacy standalone order events, removed on December 15, 2026.
      // Your code: move these flows to ORDER_UPDATES
      break;
    case 'DRIVER_STATUS':
      // Your code: update delivery tracking from event.payload.deliveryStatus
      break;
    case 'INVENTORY_OOS':
    case 'OFFER_PUBLISHED':
    case 'OFFER_UNPUBLISHED':
    case 'BUY_BOX_CHANGED':
      // Your code: update listing, stock or pricing for event.payload.sku
      break;
    case 'RETURN_CREATED':
    case 'RETURN_DELIVERED':
    case 'RETURN_INVOICED':
      // Your code: update the return in your order system
      break;
    case 'REPORT_STATUS':
      // Your code: download the report for event.payload.requestId
      break;
    case 'SELLER_PERFORMANCE_NOTIFICATIONS':
      // subType: ALARMS or REPORT
      // Your code: route alarms to operations and reports to analytics
      break;
    default:
      // Unknown or new event types: accept and ignore.
      break;
  }

  return res.status(200).send('OK');
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

module.exports = { app, verifyWalmartBasicAuth, describeEvent };

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/walmart`);
  });
}
