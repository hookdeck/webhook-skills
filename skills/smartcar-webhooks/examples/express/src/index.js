// Generated with: smartcar-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const smartcar = require('smartcar');

const app = express();

// Application Management Token (AMT) — keys the HMAC for both the VERIFY
// challenge and per-payload SC-Signature verification.
const AMT = process.env.SMARTCAR_MANAGEMENT_TOKEN;

// SC-Signature is the hex HMAC-SHA256 of the raw body, keyed with the AMT.
// Hash the bytes as received: the SDK's verifyPayload re-serializes a parsed
// object, which only matches if JSON.stringify reproduces the body exactly.
function verifySignature(rawBody, signature) {
  if (!signature) return false;
  const expected = crypto.createHmac('sha256', AMT).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Keep the raw body: the signature covers the exact bytes Smartcar sent.
app.post('/webhooks/smartcar', express.raw({ type: 'application/json' }), (req, res) => {
  const rawBody = req.body;

  // 1. Verify the SC-Signature header first. VERIFY requests are signed too,
  //    and Smartcar's docs say never to hash a challenge from an unverified
  //    request.
  if (!verifySignature(rawBody, req.headers['sc-signature'])) {
    console.error('Smartcar signature verification failed');
    return res.status(401).send('Invalid signature');
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }

  // 2. VERIFY handshake — sent when the webhook is created, its callback URL
  //    changes, or you click "Verify this webhook". Return the challenge hashed
  //    with the AMT within 15s, or the webhook isn't activated.
  if (event.eventType === 'VERIFY') {
    const hmac = smartcar.hashChallenge(AMT, event.data.challenge);
    return res.status(200).json({ challenge: hmac });
  }

  // 3. Handle the event. Dedupe on event.eventId (stable across retries);
  //    meta.deliveryId changes per delivery attempt.
  switch (event.eventType) {
    case 'VEHICLE_STATE': {
      const vehicleId = event.data.vehicle.id;
      const triggers = (event.data.triggers || []).map((t) => t.code).join(', ');
      console.log(`VEHICLE_STATE for ${vehicleId} — triggered by: ${triggers}`);
      // Your code: persist event.data.signals (order events with
      // event.meta.sequence), update dashboards, fire alerts.
      break;
    }

    case 'VEHICLE_ERROR': {
      const vehicleId = event.data.vehicle.id;
      for (const err of event.data.errors || []) {
        console.log(`VEHICLE_ERROR for ${vehicleId}: ${err.code} (${err.state})`);
      }
      // Your code: surface connection issues, and clear them when a follow-up
      // event arrives with errors[].state === 'RESOLVED'.
      break;
    }

    default:
      console.log(`Unhandled event type: ${event.eventType}`);
  }

  // Acknowledge quickly (respond within 15s). Do heavy work asynchronously.
  res.status(200).json({ received: true });
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = app;

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/smartcar`);
  });
}
