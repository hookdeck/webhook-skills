// Generated with: rootly-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

const TIMESTAMP_RE = /^\d+$/;
const SIG_RE = /^[0-9a-fA-F]{64}$/; // hex of a 32-byte HMAC-SHA256 digest

/**
 * Parse an X-Rootly-Signature header: "t=<unix seconds>,v1=<hex>".
 * Returns null when the header is missing or malformed.
 *
 * @param {string | undefined} header
 * @returns {{ timestamp: string, signatures: string[] } | null}
 */
function parseRootlySignature(header) {
  if (typeof header !== 'string' || header === '') return null;

  let timestamp = null;
  const signatures = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (key === 't') {
      if (timestamp !== null) return null; // more than one timestamp
      timestamp = value;
    } else if (key === 'v1') {
      signatures.push(value);
    }
  }

  if (timestamp === null || !TIMESTAMP_RE.test(timestamp) || signatures.length === 0) {
    return null;
  }
  return { timestamp, signatures };
}

/**
 * Verify a Rootly webhook signature.
 *
 * hex(HMAC-SHA256(signing_secret, t + raw body)), with NO separator
 * between the timestamp and the body.
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string | undefined} header - X-Rootly-Signature header value
 * @param {string | undefined} secret - Endpoint signing secret
 * @returns {boolean}
 */
function verifyRootlySignature(rawBody, header, secret) {
  if (!secret) return false;
  const parsed = parseRootlySignature(header);
  if (!parsed) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(parsed.timestamp, 'utf8'), rawBody]))
    .digest();

  // Validate the format before decoding, then compare in constant time
  return parsed.signatures.some((sig) => {
    if (!SIG_RE.test(sig)) return false;
    const received = Buffer.from(sig, 'hex');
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
function isTimestampFresh(timestamp, toleranceSeconds, nowSeconds = Date.now() / 1000) {
  if (!toleranceSeconds || toleranceSeconds <= 0) return true;
  if (!TIMESTAMP_RE.test(timestamp)) return false;
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}

app.post('/webhooks/rootly',
  // Raw bytes for every content type: the signature covers the exact body
  express.raw({ type: '*/*' }),
  (req, res) => {
    const header = req.headers['x-rootly-signature'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyRootlySignature(rawBody, header, process.env.ROOTLY_WEBHOOK_SECRET)) {
      console.error('Rootly webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    const { timestamp } = parseRootlySignature(header);
    if (!isTimestampFresh(timestamp, Number(process.env.ROOTLY_WEBHOOK_TOLERANCE_SECONDS))) {
      console.error('Rootly webhook timestamp outside tolerance');
      return res.status(401).send('Timestamp outside tolerance');
    }

    // Parse only after verification
    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).send('Invalid JSON');
    }
    if (payload === null || typeof payload !== 'object' || !payload.event) {
      return res.status(400).send('Invalid payload');
    }

    // Envelope: { event: { id, type, issued_at }, data: { ... } }
    // Use event.id to deduplicate retries (Rootly resends the same payload).
    const { id: event_id, type } = payload.event;
    const data = payload.data || {};
    console.log(`Received Rootly ${type} (event ${event_id})`);

    switch (type) {
      case 'incident.created':
        console.log(`Incident created: ${data.title} (${data.id}) status=${data.status}`);
        break;

      case 'incident.updated':
        console.log(`Incident updated: ${data.title} (${data.id}) status=${data.status}`);
        break;

      case 'incident.mitigated':
        console.log(`Incident mitigated: ${data.title} (${data.id})`);
        break;

      case 'incident.resolved':
        console.log(`Incident resolved: ${data.title} (${data.id})`);
        break;

      case 'alert.created':
        console.log(`Alert created: ${data.summary} (${data.id}) source=${data.source}`);
        break;

      default:
        // incident.cancelled, alert.updated, pulse.created, genius_workflow_run.*, ...
        console.log(`Unhandled Rootly event type: ${type}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, parseRootlySignature, verifyRootlySignature, isTimestampFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/rootly`);
  });
}
