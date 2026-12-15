// Generated with: port-io-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// x-port-signature is 'v1,' followed by the 44-character padded base64 of a 32-byte digest
const SIG_RE = /^v1,([A-Za-z0-9+/]{43}=)$/;

/**
 * Verify a Port webhook signature.
 *
 * x-port-signature = 'v1,' + base64(HMAC-SHA256(client_secret, `${x-port-timestamp}.${raw body}`))
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} signature - x-port-signature header value
 * @param {string} timestamp - x-port-timestamp header value (Unix seconds)
 * @param {string} secret - Port organization client secret
 * @returns {boolean}
 */
function verifyPortSignature(rawBody, signature, timestamp, secret) {
  if (typeof signature !== 'string' || !timestamp || !secret) {
    return false;
  }
  const match = SIG_RE.exec(signature);
  if (!match) {
    return false;
  }

  // Build the signed message as bytes: timestamp header, '.', raw body
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('base64');

  const received = Buffer.from(match[1], 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  if (received.length !== computed.length) {
    return false;
  }
  return crypto.timingSafeEqual(received, computed);
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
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

/**
 * Port's body is whatever the action/automation payload mapping produces.
 * With the mapping recommended in this skill, automations forward the trigger
 * data's `event` object ({ resourceType, action, context, diff }), and the
 * trigger type is derived from resourceType and which side of diff is null.
 * Bodies without an `event` object are treated as self-service action runs.
 */
function getPortEventType(body) {
  const event = body.event;
  if (!event || typeof event !== 'object') {
    return 'SELF_SERVICE_ACTION';
  }
  const before = event.diff ? event.diff.before : undefined;
  const after = event.diff ? event.diff.after : undefined;
  if (event.resourceType === 'entity') {
    if (before == null && after != null) return 'ENTITY_CREATED';
    if (before != null && after == null) return 'ENTITY_DELETED';
    if (before != null && after != null) return 'ENTITY_UPDATED';
  }
  if (event.resourceType === 'run') {
    if (before == null && after != null) return 'RUN_CREATED';
    if (before != null && after != null) return 'RUN_UPDATED';
  }
  return 'UNKNOWN';
}

app.post('/webhooks/port-io',
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signature = req.headers['x-port-signature'];
    const timestamp = req.headers['x-port-timestamp'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyPortSignature(rawBody, signature, timestamp, process.env.PORT_IO_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    if (!isTimestampFresh(timestamp, Number(process.env.PORT_IO_WEBHOOK_TOLERANCE_SECONDS))) {
      console.error('Webhook timestamp outside tolerance');
      return res.status(401).send('Timestamp outside tolerance');
    }

    // Parse only after verification. The body is user-defined by the payload
    // mapping, so a non-JSON or non-object body is still a genuine Port request:
    // log it and acknowledge it rather than rejecting it.
    let body;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      console.log('Received Port webhook with a non-JSON body:', rawBody.toString('utf8'));
      return res.status(200).json({ received: true });
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      console.log('Received Port webhook with a non-object JSON body:', body);
      return res.status(200).json({ received: true });
    }

    const portContext = body.port_context || {};
    const runId = portContext.runId;
    const eventType = getPortEventType(body);
    const diff = (body.event && body.event.diff) || {};
    console.log(`Received Port ${eventType} (run ${runId})`);

    switch (eventType) {
      case 'SELF_SERVICE_ACTION': {
        // A user ran a self-service action. Inputs are spread at the root.
        // Async actions (the default): report the outcome with
        // PATCH https://api.port.io/v1/actions/runs/{runId}
        const { port_context: _ctx, ...inputs } = body;
        console.log(`Action ${portContext.action} run ${runId} inputs:`, inputs);
        break;
      }

      case 'ENTITY_CREATED':
        console.log(`Entity created: ${diff.after.blueprint}/${diff.after.identifier}`);
        break;

      case 'ENTITY_UPDATED':
        console.log(`Entity updated: ${diff.after.blueprint}/${diff.after.identifier}`);
        break;

      case 'RUN_CREATED':
        console.log(`Action run created: ${diff.after.id} (${diff.after.action && diff.after.action.identifier})`);
        break;

      default:
        // ENTITY_DELETED, RUN_UPDATED and anything else
        console.log(`Unhandled Port event type: ${eventType}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyPortSignature, isTimestampFresh, getPortEventType };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/port-io`);
  });
}
