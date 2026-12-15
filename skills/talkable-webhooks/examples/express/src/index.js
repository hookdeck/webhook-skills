// Generated with: talkable-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Standard base64 of the 64-character hex digest: 86 characters plus "=="
const SIGNATURE_FORMAT = /^[A-Za-z0-9+/]{86}==$/;

/**
 * Optional timestamp window, read from TALKABLE_WEBHOOK_TOLERANCE_SECONDS. It applies only to
 * deliveries that carry x-talkable-timestamp ("Add timestamp to signature" mode).
 * Unset or 0 = no window (the default). A positive whole number of seconds rejects timestamps
 * further than that from now. Talkable recommends 300; leave it off (or wide) behind Hookdeck,
 * whose retries and replays resend the original timestamp.
 */
function toleranceFromEnv() {
  const value = process.env.TALKABLE_WEBHOOK_TOLERANCE_SECONDS;
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 0;
}

/**
 * Verify a Talkable Custom App webhook signature.
 *
 * x-talkable-signature is base64 of the lowercase HEX TEXT of HMAC-SHA256(webhook key, message).
 * The message is the raw body, or "<x-talkable-timestamp>.<raw body>" when the
 * "Add timestamp to signature" option is on. options.toleranceSeconds > 0 also rejects a
 * timestamp further than that from now; 0 (the default) skips the check. Returns { valid, error }.
 */
function verifyTalkableSignature(rawBody, signatureHeader, timestampHeader, key, options = {}) {
  const { requireTimestamp = false, toleranceSeconds = 0, now = Date.now() / 1000 } = options;
  if (typeof signatureHeader !== 'string' || !SIGNATURE_FORMAT.test(signatureHeader)) {
    return { valid: false, error: 'Missing or malformed x-talkable-signature' };
  }
  let message = rawBody;
  // Like Talkable's examples, any x-talkable-timestamp header is treated as signed
  if (timestampHeader !== undefined && timestampHeader !== null) {
    if (typeof timestampHeader !== 'string' || !/^\d+$/.test(timestampHeader)) {
      return { valid: false, error: 'Malformed x-talkable-timestamp' };
    }
    message = Buffer.concat([Buffer.from(`${timestampHeader}.`), rawBody]);
  } else if (requireTimestamp) {
    return { valid: false, error: 'Missing x-talkable-timestamp' };
  }
  const hex = crypto.createHmac('sha256', key).update(message).digest('hex');
  const expected = Buffer.from(Buffer.from(hex, 'utf8').toString('base64'));
  const received = Buffer.from(signatureHeader);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  // Optional window: the timestamp is signed, so it can be trusted once the HMAC matches
  if (
    typeof timestampHeader === 'string' &&
    toleranceSeconds > 0 &&
    Math.abs(now - Number(timestampHeader)) > toleranceSeconds
  ) {
    return { valid: false, error: 'Timestamp outside the tolerance window' };
  }
  return { valid: true };
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown');

/**
 * Custom App bodies carry no event name by default. Read a fixed-text `action` attribute you add
 * to each action's payload, or fall back to the action's documented default fields.
 */
function detectAction(body) {
  if (typeof body.action === 'string' && body.action) return body.action;
  if ('referral_status' in body) return 'referral';
  if ('refund_subtotal' in body || 'refunded_at' in body) return 'refund';
  if ('reason' in body) return 'send_reward';
  if ('share_type' in body) return 'offer_share';
  if ('event_number' in body || 'event_category' in body) return 'event';
  return 'unknown';
}

// Every field is untrusted: read through type checks, never assume a shape
function handleEvent(body) {
  const action = detectAction(body);
  switch (action) {
    case 'referral':
    case 'referral_create':
    case 'referral_status_change':
      console.log(
        `${action}: ${text(body.referral_status)} (advocate ${text(body.advocate_email)}, friend ${text(body.friend_email)})`
      );
      break;
    case 'send_reward':
      console.log(`${action}: ${text(body.reason)} reward ${text(body.amount)} coupon ${text(body.coupon_code)}`);
      break;
    case 'event':
      console.log(`${action}: ${text(body.type)} ${text(body.event_number)} ${text(body.subtotal)} ${text(body.currency_iso_code)}`);
      break;
    case 'refund':
    case 'offer_share':
    case 'sync_signups':
    case 'sync_email_optins':
    case 'sync_phone_optins':
    case 'unsubscribe':
      console.log(`${action}: ${text(body.email)}`);
      break;
    default:
      console.log(`Unhandled Talkable action: ${action}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/talkable', express.raw({ type: '*/*' }), (req, res) => {
  const key = process.env.TALKABLE_WEBHOOK_KEY;
  if (!key) {
    console.error('TALKABLE_WEBHOOK_KEY is not set');
    return res.status(500).send('Webhook key not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const result = verifyTalkableSignature(
    rawBody,
    req.headers['x-talkable-signature'],
    req.headers['x-talkable-timestamp'],
    key,
    { requireTimestamp: process.env.TALKABLE_REQUIRE_TIMESTAMP === 'true', toleranceSeconds: toleranceFromEnv() }
  );
  if (!result.valid) {
    console.error(`Talkable webhook verification failed: ${result.error}`);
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

  // Failed deliveries can be retried: dedupe on an id you add as a payload attribute
  // (e.g. event_id = {{ origin.id }})
  handleEvent(body);

  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Talkable webhook server listening on port ${port}`));
}

module.exports = { app, verifyTalkableSignature, toleranceFromEnv, detectAction, handleEvent };
