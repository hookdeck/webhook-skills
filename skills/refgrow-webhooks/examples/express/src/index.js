// Generated with: refgrow-webhooks skill
// https://github.com/hookdeck/webhook-skills

const express = require('express');
const crypto = require('crypto');
require('dotenv').config({ quiet: true });

const app = express();
const PORT = process.env.PORT || 3000;

// Refgrow signs the raw request body:
//   X-Refgrow-Signature: "sha256=" + lowercase hex HMAC-SHA256 of the raw body
// The key is the webhook's secret, used as a plain string.
// https://refgrow.com/docs/webhooks
function verifyRefgrow(rawBody, signatureHeader, secret) {
  if (!secret || typeof signatureHeader !== 'string') return false;
  // Check the format before decoding (Buffer.from(..., 'hex') drops bad characters)
  const match = /^sha256=([0-9a-fA-F]{64})$/.exec(signatureHeader);
  if (!match) return false;

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const received = Buffer.from(match[1], 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

// Raw body is required: the signature covers the exact bytes Refgrow sent.
app.post('/webhooks/refgrow', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.REFGROW_WEBHOOK_SECRET;
  if (!secret) {
    console.error('REFGROW_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyRefgrow(rawBody, req.headers['x-refgrow-signature'], secret)) {
    console.error('Refgrow webhook signature verification failed');
    return res.status(401).send('Invalid signature');
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  if (payload === null || typeof payload !== 'object') {
    return res.status(400).send('Invalid payload');
  }

  const { affiliate = {}, conversion = {}, payout = {}, referral = {}, referrer = {} } = payload;

  switch (payload.event) {
    case 'conversion.created':
    case 'conversion.updated':
      console.log(`Conversion ${conversion.id} (${payload.event}): ${conversion.amount}, commission ${conversion.commission_amount} for partner ${referrer.id}`);
      break;
    case 'affiliate.created':
    case 'affiliate.updated':
      console.log(`Partner ${affiliate.id} (${payload.event}): ${affiliate.email ?? affiliate.user_email}`);
      break;
    case 'referral.created':
      console.log(`Referral ${referral.id} for partner ${referral.affiliate_id}`);
      break;
    case 'payout.created':
      console.log(`Payout ${payout.id}: ${payout.amount} to partner ${affiliate.id}`);
      break;
    case 'test':
      console.log('Test event received');
      break;
    default:
      console.log(`Unhandled event: ${payload.event}`);
  }

  res.json({ received: true });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Refgrow webhook server listening on http://localhost:${PORT}`);
  });
}

module.exports = { app, verifyRefgrow };
