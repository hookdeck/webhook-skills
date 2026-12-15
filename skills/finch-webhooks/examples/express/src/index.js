// Generated with: finch-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Each Finch-Signature entry is "v1," + the 44-character padded base64 of a 32-byte digest
const SIG_RE = /^[A-Za-z0-9+/]{43}=$/;
const SECRET_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Decode the Finch webhook secret into the HMAC key bytes.
 * The secret is base64; an optional whsec_ prefix is stripped first.
 *
 * @param {string | undefined} secret
 * @returns {Buffer | null} null when the secret is missing or not valid base64
 */
function decodeFinchSecret(secret) {
  if (!secret) return null;
  const encoded = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  if (!encoded || !SECRET_RE.test(encoded)) return null;
  return Buffer.from(encoded, 'base64');
}

/**
 * Verify a Finch webhook signature.
 *
 * base64(HMAC-SHA256(base64decode(secret), "<Finch-Event-Id>.<Finch-Timestamp>.<raw body>")).
 * Finch-Signature is a space-separated list of "<version>,<base64>" entries (several during
 * a secret rotation); the webhook is valid if any v1 entry matches.
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string | undefined} eventId - Finch-Event-Id header value
 * @param {string | undefined} timestamp - Finch-Timestamp header value (Unix seconds)
 * @param {string | undefined} signatureHeader - Finch-Signature header value
 * @param {string | undefined} secret - Webhook secret from the Finch Developer Dashboard
 * @returns {boolean}
 */
function verifyFinchSignature(rawBody, eventId, timestamp, signatureHeader, secret) {
  if (!eventId || !timestamp || !signatureHeader) return false;
  const key = decodeFinchSecret(secret);
  if (!key || key.length === 0) return false;

  // Header values exactly as received (Node exposes header bytes as latin1 strings)
  const signedContent = Buffer.concat([
    Buffer.from(eventId, 'latin1'),
    Buffer.from('.', 'utf8'),
    Buffer.from(timestamp, 'latin1'),
    Buffer.from('.', 'utf8'),
    rawBody,
  ]);
  const expected = Buffer.from(
    crypto.createHmac('sha256', key).update(signedContent).digest('base64'),
    'latin1'
  );

  return signatureHeader.split(' ').some((entry) => {
    const comma = entry.indexOf(',');
    if (comma === -1 || entry.slice(0, comma) !== 'v1') return false; // skip other versions
    const signature = entry.slice(comma + 1);
    if (!SIG_RE.test(signature)) return false; // validate format before comparing
    const candidate = Buffer.from(signature, 'latin1');
    try {
      return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
    } catch {
      return false;
    }
  });
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original Finch-Timestamp.
 * The timestamp is Unix SECONDS.
 */
function isTimestampFresh(timestamp, toleranceSeconds, nowSeconds = Date.now() / 1000) {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!/^\d+$/.test(timestamp)) {
    return false;
  }
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}

app.post('/webhooks/finch',
  express.raw({ type: '*/*' }),
  (req, res) => {
    const eventId = req.headers['finch-event-id'];
    const timestamp = req.headers['finch-timestamp'];
    const signatureHeader = req.headers['finch-signature'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyFinchSignature(rawBody, eventId, timestamp, signatureHeader, process.env.FINCH_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    if (!isTimestampFresh(timestamp, Number(process.env.FINCH_WEBHOOK_TOLERANCE_SECONDS))) {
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
    if (event === null || typeof event !== 'object') {
      return res.status(400).send('Invalid payload');
    }

    // Finch can deliver the same event more than once: dedupe on Finch-Event-Id
    const { event_type: eventType, connection_id: connectionId } = event;
    const data = event.data || {};
    console.log(`Received ${eventType} (${eventId}) for connection ${connectionId}`);

    const resource = typeof eventType === 'string' ? eventType.split('.')[0] : '';

    if (eventType === 'account.updated') {
      // data.status: pending, processing, connected, reauth, error_permissions, ...
      console.log(`Connection status is now ${data.status}`);
      if (data.status === 'reauth') {
        // Prompt the employer to re-authenticate through Finch Connect
      }
    } else if (
      eventType === 'job.initial_data_sync_org.succeeded' ||
      eventType === 'job.initial_data_sync_payroll.succeeded'
    ) {
      // Initial sync is done: start reading the org or payroll endpoints
      console.log(`Initial data sync finished (job ${data.job_id})`);
    } else if (resource === 'job' && eventType.endsWith('.completed')) {
      // job.data_sync_all.completed, job.benefit_enroll.completed, ...
      // Fires on success AND failure: fetch the job to see its outcome
      console.log(`Job ${data.job_id} completed; check ${data.job_url}`);
    } else if (['directory', 'employment', 'individual'].includes(resource)) {
      // {resource}.created / .updated / .deleted for one individual
      console.log(`${eventType}: re-fetch individual ${data.individual_id}`);
    } else if (resource === 'payment' || resource === 'pay_statement') {
      // payment.* carries payment_id + pay_date; pay_statement.* carries payment_id + individual_id
      console.log(`${eventType}: re-fetch payment ${data.payment_id}`);
    } else if (eventType === 'company.updated') {
      console.log('Company data changed; re-fetch /employer/company');
    } else {
      // `test` (dashboard test webhook) and anything new
      console.log(`Unhandled event type: ${eventType}`);
    }

    // Respond quickly; do heavy work asynchronously
    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyFinchSignature, decodeFinchSecret, isTimestampFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/finch`);
  });
}
