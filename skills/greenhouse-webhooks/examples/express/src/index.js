// Generated with: greenhouse-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// The Signature header is "sha256 " followed by the 64-character hex digest.
// Match the exact header value: no trimming, no other prefixes.
const SIG_RE = /^sha256 ([0-9a-fA-F]{64})$/;

/**
 * Verify a Greenhouse web hook signature.
 *
 * Signature: sha256 <hex(HMAC-SHA256(secret_key, raw body))>
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string|undefined} signatureHeader - Signature header value
 * @param {string|undefined} secret - The web hook's Secret key
 * @returns {boolean}
 */
function verifyGreenhouseSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || typeof signatureHeader !== 'string' || !secret) {
    return false;
  }
  const match = SIG_RE.exec(signatureHeader);
  if (!match) {
    return false;
  }

  // Format is validated above, so hex decoding can't silently drop characters
  const received = Buffer.from(match[1], 'hex');
  const expected = crypto
    .createHmac('sha256', Buffer.from(secret, 'utf8'))
    .update(rawBody)
    .digest();

  try {
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  } catch {
    return false;
  }
}

app.post('/webhooks/greenhouse',
  // Raw bytes for any content type: Greenhouse signs the body exactly as sent
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signature = req.headers['signature'];
    const eventId = req.headers['greenhouse-event-id'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyGreenhouseSignature(rawBody, signature, process.env.GREENHOUSE_WEBHOOK_SECRET)) {
      console.error('Greenhouse webhook signature verification failed');
      return res.status(401).send('Invalid signature');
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

    const { action, payload = {} } = event;
    const application = (payload && payload.application) || {};
    const candidate = application.candidate || {};
    const candidateName = [candidate.first_name, candidate.last_name].filter(Boolean).join(' ');

    // Greenhouse-Event-ID is unique per delivery: use it to deduplicate retries
    console.log(`Received Greenhouse ${action} (event ${eventId})`);

    switch (action) {
      case 'new_candidate_application': {
        const jobs = (application.jobs || []).map((job) => job.name).join(', ');
        console.log(`New application ${application.id} from ${candidateName} for ${jobs}`);
        break;
      }

      case 'candidate_stage_change': {
        const stage = application.current_stage && application.current_stage.name;
        console.log(`Application ${application.id} (${candidateName}) moved to ${stage}`);
        break;
      }

      case 'hire_candidate': {
        const startsAt = application.offer && application.offer.starts_at;
        console.log(`${candidateName} hired on application ${application.id}, starts ${startsAt}`);
        break;
      }

      default:
        // The ping sent when a web hook is saved, and every other action
        console.log(`Unhandled Greenhouse action: ${action}`);
    }

    // Greenhouse treats anything other than HTTP 200 as a failure
    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyGreenhouseSignature };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/greenhouse`);
  });
}
