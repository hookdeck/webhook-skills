// Generated with: webinarjam-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const crypto = require('crypto');
const express = require('express');

const app = express();

/**
 * Constant-time string comparison. Hashing both sides first gives equal-length
 * buffers, so timingSafeEqual never throws and the secret's length isn't leaked.
 */
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * WebinarJam does not sign requests. The only authentication is the header you add on the
 * Custom Webhook integration: the Bearer token option sends the token in the Authorization
 * header (WebinarJam doesn't print the exact value, so log one request and store exactly what
 * arrives), and the Custom header option sends the name and value you chose. The header name
 * comes from WEBINARJAM_WEBHOOK_HEADER (default Authorization), and the WHOLE value is compared
 * with WEBINARJAM_WEBHOOK_SECRET. Don't strip or parse a prefix.
 */
function verifyWebinarJamRequest(headers, config = process.env) {
  const expected = config.WEBINARJAM_WEBHOOK_SECRET;
  if (!expected) return false; // never accept when unconfigured
  const name = (config.WEBINARJAM_WEBHOOK_HEADER || 'Authorization').toLowerCase();
  const received = headers[name]; // Node lower-cases incoming header names
  if (typeof received !== 'string' || !received) return false;
  return safeEqual(received, expected);
}

/**
 * WebinarJam documents neither the content type nor the field names, so parse what arrives:
 * form fields, JSON, or the raw text if it's neither. Log a real request and adjust.
 */
function parseBody(raw, contentType = '') {
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(raw));
  }
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

/**
 * WebinarJam sends no documented field naming the trigger. Give each automation rule its own
 * URL with a `trigger` parameter you choose, such as
 * https://example.com/webhooks/webinarjam?trigger=registered. These values are yours, not
 * WebinarJam's.
 */
function handleTrigger(trigger, lead) {
  switch (trigger) {
    case 'registered': // rule: If they register
      // Your code: add the lead to your CRM
      break;

    case 'attended-live': // rule: If they attend the live webinar
      // Your code: tag the lead as an attendee
      break;

    case 'attended-replay': // rule: If they attend the webinar replay
      // Your code: tag the lead as a replay viewer
      break;

    case 'purchased': // rule: If they purchase your product
      // Your code: mark the lead as a customer
      break;

    case 'missed': // rule: If they miss the webinar (sent after the session ends)
      // Your code: send the replay link
      break;

    case 'left-early': // rule: If they leave early (sent after the session ends)
      // Your code: follow up with the replay
      break;

    default:
      console.log(`Unrouted WebinarJam request (trigger=${trigger}):`, lead);
  }
}

// Read the body raw so the request is authenticated before anything is parsed,
// whatever Content-Type WebinarJam uses.
app.post('/webhooks/webinarjam', express.raw({ type: '*/*' }), (req, res) => {
  if (!process.env.WEBINARJAM_WEBHOOK_SECRET) {
    return res.status(500).json({ error: 'Webhook authentication not configured' });
  }
  if (!verifyWebinarJamRequest(req.headers)) {
    return res.status(401).json({ error: 'Invalid or missing webhook credential' });
  }

  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  const lead = parseBody(raw, req.get('content-type'));

  try {
    handleTrigger(req.query.trigger, lead);
  } catch (err) {
    console.error('Error handling WebinarJam webhook:', err);
    return res.status(500).json({ error: 'Handler error' });
  }

  res.status(200).json({ received: true });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

module.exports = app;
module.exports.verifyWebinarJamRequest = verifyWebinarJamRequest;
module.exports.parseBody = parseBody;

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/webinarjam`);
  });
}
