// Generated with: recurly-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config();
const crypto = require('crypto');
const express = require('express');

const app = express();

const WEBHOOK_SECRET = process.env.RECURLY_WEBHOOK_SECRET;
const BASIC_AUTH_USER = process.env.RECURLY_WEBHOOK_USER;
const BASIC_AUTH_PASSWORD = process.env.RECURLY_WEBHOOK_PASSWORD;

/**
 * Constant-time string comparison that never throws on length mismatch.
 */
function safeEqual(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verify the `recurly-signature` header for a JSON webhook.
 *
 * Header format: "<timestamp>,<sig1>,<sig2>,..."
 *   - timestamp: Unix time in milliseconds, per Recurly's docs
 *   - sig*:      hex HMAC-SHA256 signatures (more than one during a 24h key rotation)
 *
 * Signed message: `${timestamp}.${rawBody}` over the RAW, unparsed request body.
 * The notification is valid if ANY signature matches (constant-time compare).
 */
function verifyRecurlySignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !secret) return false;

  const [timestamp, ...signatures] = signatureHeader.split(',');
  if (!timestamp || signatures.length === 0) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody) // Buffer — hashed as raw bytes
    .digest('hex');
  const expectedBuf = Buffer.from(expected);

  return signatures.some((sig) => {
    const sigBuf = Buffer.from(sig.trim());
    if (sigBuf.length !== expectedBuf.length) return false;
    try {
      return crypto.timingSafeEqual(sigBuf, expectedBuf);
    } catch {
      return false;
    }
  });
}

/**
 * Verify HTTP Basic Auth. Only enforced when credentials are configured in the
 * environment (i.e. you set them on the endpoint in Recurly too).
 */
function verifyBasicAuth(authHeader) {
  if (!BASIC_AUTH_USER && !BASIC_AUTH_PASSWORD) return true; // not configured → skip
  if (!authHeader || !authHeader.startsWith('Basic ')) return false;
  const decoded = Buffer.from(authHeader.slice('Basic '.length), 'base64').toString('utf8');
  const sep = decoded.indexOf(':');
  const user = decoded.slice(0, sep);
  const password = decoded.slice(sep + 1);
  return safeEqual(user, BASIC_AUTH_USER || '') && safeEqual(password, BASIC_AUTH_PASSWORD || '');
}

// Recurly webhook endpoint. Use the RAW body so signature verification sees the
// exact bytes Recurly signed — never parse before verifying.
app.post('/webhooks/recurly', express.raw({ type: '*/*' }), (req, res) => {
  // 1. Optional HTTP Basic Auth (defense in depth; the only check XML endpoints have)
  if (!verifyBasicAuth(req.headers['authorization'])) {
    return res.status(401).send('Unauthorized');
  }

  // 2. Verify the signature over the raw body
  const signature = req.headers['recurly-signature'];
  if (!signature) {
    return res.status(400).send('Missing recurly-signature header');
  }
  if (!verifyRecurlySignature(req.body, signature, WEBHOOK_SECRET)) {
    return res.status(400).send('Invalid signature');
  }

  // 3. Parse AFTER verification. A JSON notification is a small object that
  //    names the event with `object_type` and `event_type`, plus the object's
  //    identifier (`uuid` for subscriptions and payments).
  let notification;
  try {
    notification = JSON.parse(req.body.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }

  // The same across retries: use it to skip notifications you've already handled.
  const notificationId = req.headers['recurly-notification-id'];
  const eventKey = `${notification.object_type}.${notification.event_type}`;

  // 4. Dispatch on object_type + event_type
  switch (eventKey) {
    case 'subscription.created':
      console.log('New subscription:', notification.uuid, notificationId);
      // Your code: provision access, send a welcome email, etc.
      break;

    case 'subscription.updated':
      console.log('Subscription updated:', notification.uuid);
      // Your code: adjust entitlements for the new plan or quantity.
      break;

    case 'subscription.canceled':
      console.log('Subscription canceled:', notification.uuid);
      // Your code: schedule access removal at term end.
      break;

    case 'subscription.expired':
      console.log('Subscription expired:', notification.uuid);
      // Your code: revoke access.
      break;

    case 'subscription.renewed':
      console.log('Subscription renewed:', notification.uuid);
      // Your code: extend access for the new term.
      break;

    case 'payment.succeeded':
      console.log('Payment succeeded:', notification.uuid);
      // Your code: record the payment, send a receipt.
      break;

    case 'payment.failed':
      console.log('Payment failed:', notification.uuid);
      // Your code: notify the customer.
      break;

    default:
      console.log(`Unhandled notification: ${eventKey}`);
  }

  // Optional: confirm state with the Recurly API before acting on it. Webhooks
  // can arrive out of order, so fetch the object to read its current state:
  //
  //   const recurly = require('recurly');
  //   const client = new recurly.Client(process.env.RECURLY_API_KEY);
  //   const sub = await client.getSubscription('uuid-' + notification.uuid);

  // Acknowledge receipt quickly; do heavy work asynchronously.
  res.status(200).json({ received: true });
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = app;

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/recurly`);
  });
}
