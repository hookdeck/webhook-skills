// Generated with: zerohash-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config();
const express = require('express');
const crypto = require('crypto');

const app = express();

// zerohash sets one security method per platform:
//  - RSA (the default): set ZEROHASH_RSA_PUBLIC_KEY to the PEM "zh-public-key"
//    your zerohash representative gives you (one per environment).
//  - Shared Secret (HMAC): set ZEROHASH_WEBHOOK_SECRET to the secret zerohash
//    configured for your platform.
const rsaPublicKey = process.env.ZEROHASH_RSA_PUBLIC_KEY;
const webhookSecret = process.env.ZEROHASH_WEBHOOK_SECRET;

// zerohash's docs suggest a window of ±5 minutes.
const TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Verify a zerohash webhook.
 *
 * Both methods sign the RAW request body with the x-zh-hook-timestamp value
 * appended (no delimiter). The timestamp is UNIX time in milliseconds.
 *  - RSA: x-zh-hook-rsa-signature = hex RSA-PSS (SHA-256, MGF1-SHA256) signature.
 *  - Shared Secret: x-zh-hook-signature = hex HMAC-SHA256(secret, payload + timestamp).
 * The legacy -256 headers sign the payload alone and will be phased out.
 */
function verifyZeroHash(rawBody, headers) {
  const timestamp = headers['x-zh-hook-timestamp'];
  if (!timestamp || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Date.now() - Number(timestamp)) > TOLERANCE_MS) return false;

  const signedMessage = Buffer.concat([rawBody, Buffer.from(timestamp, 'utf8')]);

  const rsaSignature = headers['x-zh-hook-rsa-signature'];
  if (rsaSignature && rsaPublicKey) {
    try {
      return crypto.verify(
        'sha256',
        signedMessage,
        {
          key: rsaPublicKey,
          padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
          saltLength: crypto.constants.RSA_PSS_SALTLEN_AUTO,
        },
        Buffer.from(rsaSignature, 'hex')
      );
    } catch {
      return false;
    }
  }

  const hmacSignature = headers['x-zh-hook-signature'];
  if (hmacSignature && webhookSecret) {
    const expected = crypto
      .createHmac('sha256', webhookSecret)
      .update(signedMessage)
      .digest('hex');
    return timingSafeEqual(expected, hmacSignature);
  }

  return false;
}

function timingSafeEqual(a, b) {
  try {
    return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false; // length mismatch => invalid
  }
}

// zerohash webhook endpoint.
// Must use the RAW body for signature verification - do not parse JSON first.
app.post('/webhooks/zerohash', express.raw({ type: '*/*' }), (req, res) => {
  const rawBody = req.body; // a Buffer, thanks to express.raw()

  if (!req.headers['x-zh-hook-rsa-signature'] && !req.headers['x-zh-hook-signature']) {
    return res.status(400).send('Missing zerohash signature header');
  }

  if (!verifyZeroHash(rawBody, req.headers)) {
    return res.status(400).send('Invalid signature');
  }

  // The payload type travels in a header; bodies don't carry it.
  const payloadType = req.headers['x-zh-hook-payload-type'];
  // zerohash provides this ID for idempotency checks.
  const notificationId = req.headers['x-zh-hook-notification-id'];
  const data = JSON.parse(rawBody.toString('utf8'));

  // Your code: skip notificationId if you've already processed it.
  switch (payloadType) {
    case 'trade.status_changed':
      console.log(`Trade ${data.trade_id} state: ${data.trade_state}`);
      // Your code: accepted, active or terminated (settled).
      break;

    case 'payment_status_changed':
      // ACH and RTP bodies use transaction_id and payment_status;
      // blockchain payment bodies use payment_id and status.
      console.log(
        `Payment ${data.transaction_id || data.payment_id} status: ${
          data.payment_status || data.status
        }`
      );
      // Your code: update the payment's state.
      break;

    case 'participant_status_changed':
      console.log(`Participant ${data.participant_code}: ${data.participant_status}`);
      // Your code: enable or restrict the customer.
      break;

    case 'account_balance.changed':
      console.log(`Balance: ${data.asset} ${data.account_type} = ${data.balance}`);
      // Your code: reconcile the account balance.
      break;

    default:
      console.log(`Unhandled payload type: ${payloadType} (${notificationId})`);
  }

  // Return 200 quickly to acknowledge receipt.
  res.json({ received: true });
});

// Health check endpoint.
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing.
module.exports = app;

// Start the server only when run directly (not when imported for testing).
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/zerohash`);
  });
}
