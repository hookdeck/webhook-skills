// Generated with: salesforge-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// v1 is the lowercase hex HMAC-SHA256 digest (64 characters)
const SIG_RE = /^[0-9a-f]{64}$/;
// t is a Unix timestamp in seconds
const TIMESTAMP_RE = /^[0-9]+$/;
const DOT = Buffer.from('.', 'utf8');

/**
 * Parse `t=<unix seconds>,v1=<hex>`: split on ',', then each part on its first '='.
 * Values are kept exactly as received (no trimming or re-formatting).
 */
function parseSignatureHeader(header) {
  const parsed = { t: [], v1: [] };
  for (const part of String(header).split(',')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const key = part.slice(0, i);
    const value = part.slice(i + 1);
    if (key === 't' || key === 'v1') parsed[key].push(value);
  }
  return parsed;
}

/**
 * Verify a Salesforge webhook signature.
 *
 * v1 = hex(HMAC-SHA256(key = whole signingSecret incl. whsec_ prefix,
 *                      msg = event_id + "." + t + "." + raw body))
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} signatureHeader - X-SalesforgeAI-Webhook-Signature header value
 * @param {string} eventId - X-SalesforgeAI-Webhook-Event-ID header value
 * @param {string} secret - signingSecret, including the whsec_ prefix
 * @returns {boolean}
 */
function verifySalesforgeSignature(rawBody, signatureHeader, eventId, secret) {
  if (!Buffer.isBuffer(rawBody) || !signatureHeader || !eventId || !secret) {
    return false;
  }

  const { t, v1 } = parseSignatureHeader(signatureHeader);
  if (t.length !== 1 || !TIMESTAMP_RE.test(t[0])) return false;
  // Check the format before comparing anything
  const candidates = v1.filter((sig) => SIG_RE.test(sig));
  if (candidates.length === 0) return false;

  // Build the signed message as bytes; header values are used exactly as received
  const message = Buffer.concat([
    Buffer.from(eventId, 'latin1'),
    DOT,
    Buffer.from(t[0], 'latin1'),
    DOT,
    rawBody,
  ]);
  // The key is the whole secret string as UTF-8 (do NOT strip or decode whsec_)
  const expected = Buffer.from(
    crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(message).digest('hex'),
    'latin1'
  );

  return candidates.some((sig) => {
    const received = Buffer.from(sig, 'latin1');
    if (received.length !== expected.length) return false;
    try {
      return crypto.timingSafeEqual(received, expected);
    } catch {
      return false;
    }
  });
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * The timestamp is Unix SECONDS.
 */
function isTimestampFresh(timestamp, toleranceSeconds, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!TIMESTAMP_RE.test(String(timestamp))) {
    return false;
  }
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}

app.post('/webhooks/salesforge',
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signatureHeader = req.headers['x-salesforgeai-webhook-signature'];
    const eventId = req.headers['x-salesforgeai-webhook-event-id'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifySalesforgeSignature(rawBody, signatureHeader, eventId, process.env.SALESFORGE_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    const timestamp = parseSignatureHeader(signatureHeader).t[0];
    if (!isTimestampFresh(timestamp, Number(process.env.SALESFORGE_WEBHOOK_TOLERANCE_SECONDS))) {
      console.error('Webhook timestamp outside tolerance');
      return res.status(401).send('Timestamp outside tolerance');
    }

    // Parse only after verification
    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).send('Invalid JSON');
    }
    if (event === null || typeof event !== 'object' || Array.isArray(event)) {
      return res.status(400).send('Invalid payload');
    }

    // Each webhook subscribes to one event type; the body names it in webhookInfo.type.
    // The event ID header is the deduplication key.
    const type = event.webhookInfo && event.webhookInfo.type;
    console.log(`Received Salesforge ${type} (event ${eventId})`);

    switch (type) {
      case 'email_sent':
        // A sequence email was sent to a contact
        console.log('Email sent');
        break;

      case 'email_replied':
      case 'lead_replied':
        // A contact replied (lead_replied supersedes email_replied on multichannel sequences)
        console.log('Lead replied');
        break;

      case 'email_bounced':
        // The email bounced: stop contacting this address
        console.log('Email bounced');
        break;

      case 'contact_unsubscribed':
        // The contact unsubscribed: suppress them in your systems too
        console.log('Contact unsubscribed');
        break;

      default:
        // email_opened, link_clicked, label_changed, meeting_booked, linkedin_* and anything new
        console.log(`Unhandled event type: ${type}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifySalesforgeSignature, parseSignatureHeader, isTimestampFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/salesforge`);
  });
}
