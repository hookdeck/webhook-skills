// Generated with: zocdoc-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// One webhook-signature entry: "v<version>:<44-char padded base64 of a 32-byte digest>"
const ENTRY_RE = /^v[0-9]+:([A-Za-z0-9+/]{43}=)$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Decode the shared key from the Zocdoc API team. The HMAC key is the
 * BASE64-DECODED key, not its text. Leading/trailing whitespace (e.g. a
 * trailing newline from a pasted key) is trimmed first; after that, only
 * canonical standard base64 is accepted: Node's decoder silently drops stray
 * characters and padding bits, so a typo would otherwise turn into a
 * different key without any error.
 *
 * @param {string|undefined} rawKey - ZOCDOC_WEBHOOK_SECRET
 * @returns {Buffer|null} key bytes, or null if missing or not canonical base64
 */
function decodeZocdocKey(rawKey) {
  const sharedKey = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!sharedKey || !BASE64_RE.test(sharedKey)) {
    return null;
  }
  const key = Buffer.from(sharedKey, 'base64');
  const unpadded = sharedKey.replace(/=+$/, '');
  if (key.length === 0 || key.toString('base64').replace(/=+$/, '') !== unpadded) {
    return null;
  }
  return key;
}

/**
 * Verify a Zocdoc webhook signature.
 *
 * webhook-signature is "v1:<base64>;v2:<base64>" (entries separated by semicolons).
 * Each entry is base64(HMAC-SHA256(base64-decoded key, "<webhook-timestamp>.<raw body>")).
 * The request is valid if any well-formed entry matches.
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string|undefined} signatureHeader - webhook-signature header value
 * @param {string|undefined} timestamp - webhook-timestamp header value (Unix seconds)
 * @param {Buffer} key - Decoded shared key (see decodeZocdocKey)
 * @returns {boolean}
 */
function verifyZocdocSignature(rawBody, signatureHeader, timestamp, key) {
  if (!signatureHeader || !timestamp || !key || key.length === 0) {
    return false;
  }

  // Signed message as bytes: exact timestamp header, '.', raw body
  const expected = crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('base64');
  const expectedBuf = Buffer.from(expected, 'latin1');

  let matched = false;
  for (const entry of signatureHeader.split(';')) {
    const m = ENTRY_RE.exec(entry);
    if (!m) continue; // ignore malformed entries; never decode unvalidated base64
    const candidate = Buffer.from(m[1], 'latin1');
    // Both are 44 ASCII characters, so lengths always match here
    if (candidate.length === expectedBuf.length && crypto.timingSafeEqual(candidate, expectedBuf)) {
      matched = true;
    }
  }
  return matched;
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * webhook-timestamp is Unix SECONDS.
 */
function isTimestampFresh(timestamp, toleranceSeconds, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!/^\d+$/.test(timestamp)) {
    return false;
  }
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}

// Read the raw bytes for ANY content type, so the exact body is what gets verified
app.post('/webhooks/zocdoc',
  express.raw({ type: '*/*' }),
  (req, res) => {
    const key = decodeZocdocKey(process.env.ZOCDOC_WEBHOOK_SECRET);
    if (!key) {
      console.error(
        'ZOCDOC_WEBHOOK_SECRET is missing or not canonical base64 ' +
        '(for a sandbox key, generate one with `openssl rand -base64 32`)'
      );
      return res.status(500).send('Webhook secret not configured');
    }

    const signature = req.headers['webhook-signature'];
    const timestamp = req.headers['webhook-timestamp'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyZocdocSignature(rawBody, signature, timestamp, key)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    if (!isTimestampFresh(timestamp, Number(process.env.ZOCDOC_WEBHOOK_TOLERANCE_SECONDS))) {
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

    // Zocdoc times out after 5 seconds: acknowledge fast, do slow work asynchronously.
    // Retries can redeliver a notification, so processing must be idempotent.
    switch (event.event_type) {
      case 'appointment_updated': {
        const appt = (event.data && event.data.appointment_data) || {};
        // appointment_update_type: updated | cancelled | created
        console.log(
          `Appointment ${appt.appointment_id} ${appt.appointment_update_type}`,
          (appt.changed_attributes || []).map((a) => a.attribute_path)
        );
        break;
      }

      case 'insurance_plans_updated':
      case 'insurance_carriers_updated': {
        // changed_entities has insurance_plan_id or insurance_carrier_id per entry.
        // Re-fetch what you use (Get Insurance Plan); dedup on the entity id.
        const ids = (event.changed_entities || []).map(
          (e) => e.insurance_plan_id || e.insurance_carrier_id
        );
        console.log(`${event.event_type} (${event.event_id}):`, ids);
        break;
      }

      default:
        console.log(`Unhandled event type: ${event.event_type}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, decodeZocdocKey, verifyZocdocSignature, isTimestampFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/zocdoc`);
  });
}
