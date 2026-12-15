// Generated with: scalr-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// X-Signature is the lowercase hex HMAC-SHA256 digest: exactly 64 characters
const SIG_RE = /^[0-9a-f]{64}$/;

// RFC 7231 IMF-fixdate, the form Scalr sends: "Tue, 14 Nov 2023 22:13:20 GMT"
const DATE_RE =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * Verify a Scalr webhook signature.
 *
 * hex(HMAC-SHA256(secret_key, raw body + Date header)), with the raw body
 * FIRST and the Date header value appended directly after it (no separator).
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} signature - X-Signature header value
 * @param {string} date - Date header value, exactly as received
 * @param {string} secret - The secret key set on the webhook in Scalr
 * @returns {boolean}
 */
function verifyScalrSignature(rawBody, signature, date, secret) {
  if (!signature || !date || !secret || !SIG_RE.test(signature)) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([rawBody, Buffer.from(date, 'latin1')]))
    .digest('hex');

  try {
    // Both are 64 hex characters here; the try/catch guards any length mismatch
    return crypto.timingSafeEqual(Buffer.from(signature, 'latin1'), Buffer.from(expected, 'latin1'));
  } catch {
    return false;
  }
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original Date header.
 */
function isDateFresh(date, toleranceSeconds, now = Date.now()) {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!DATE_RE.test(date)) {
    return false;
  }
  const sent = Date.parse(date);
  if (Number.isNaN(sent)) {
    return false;
  }
  return Math.abs(now - sent) <= toleranceSeconds * 1000;
}

app.post('/webhooks/scalr',
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signature = req.headers['x-signature'];
    const date = req.headers['date'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyScalrSignature(rawBody, signature, date, process.env.SCALR_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    if (!isDateFresh(date, Number(process.env.SCALR_WEBHOOK_TOLERANCE_SECONDS))) {
      console.error('Webhook Date header outside tolerance');
      return res.status(401).send('Date outside tolerance');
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

    const eventName = event['event-name'];
    const run = event.run || {};
    const workspace = event.workspace || {};
    console.log(`Received ${eventName} for run ${run.id} in workspace ${workspace.name}`);

    switch (eventName) {
      case 'run:completed':
        // The run finished successfully (run.status is e.g. "applied")
        console.log(`Run ${run.id} completed with status ${run.status}`);
        break;

      case 'run:errored':
        // The run stopped: an error in the code, a cancellation or a policy failure
        console.log(`Run ${run.id} errored with status ${run.status}: ${run.url}`);
        break;

      case 'run:needs_attention':
        // Someone must approve the plan or override a policy
        console.log(`Run ${run.id} needs attention: ${run.url}`);
        break;

      default:
        console.log(`Unhandled event: ${eventName}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyScalrSignature, isDateFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/scalr`);
  });
}
