require('dotenv').config({ quiet: true });
const express = require('express');
const { verifyWebhook } = require('@carbium/sdk/webhooks');

const app = express();
const PORT = process.env.PORT || 3000;

// What to answer when verifyWebhook refuses a delivery. Any other reason is a signature that does not hold: 401.
const REFUSALS = {
  missing_header: [400, 'Missing webhook-id, webhook-timestamp or webhook-signature header'],
  bad_secret: [500, 'CARBIUM_WEBHOOK_SECRET is not a whsec_ secret'],
  bad_json: [400, 'Invalid JSON'],
};

// Optional replay window in seconds. Off by default: Hookdeck retries and replays keep the original
// timestamp, so a window would reject late redeliveries. Set CARBIUM_WEBHOOK_TOLERANCE_SECONDS to a
// positive whole number (Carbium advises 300) to opt in; anything else leaves the check off.
function toleranceSeconds() {
  const raw = (process.env.CARBIUM_WEBHOOK_TOLERANCE_SECONDS ?? '').trim();
  return /^\d+$/.test(raw) && Number(raw) > 0 ? Number(raw) : Infinity;
}

// Raw body for any content type, so the exact bytes Carbium signed are checked
app.use('/webhooks/carbium', express.raw({ type: '*/*', limit: '1mb' }));

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.post('/webhooks/carbium', async (req, res) => {
  const secret = process.env.CARBIUM_WEBHOOK_SECRET;
  if (!secret) {
    return res.status(500).json({ error: 'CARBIUM_WEBHOOK_SECRET not configured' });
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  let events;
  try {
    events = await verifyWebhook(rawBody, req.headers, secret, { toleranceSeconds: toleranceSeconds() });
  } catch (err) {
    const [status, error] = REFUSALS[err.reason] ?? [401, 'Invalid signature'];
    return res.status(status).json({ error });
  }

  // Answer first: Carbium waits 15 seconds, then sends the same event again
  res.sendStatus(200);

  // Dedupe on webhook-id: it is the same on every try, and delivery is at least once
  const id = req.headers['webhook-id'];
  for (const event of events) handle(id, event);
});

// There is no event type field: the shape of the item tells what arrived
function handle(id, event) {
  if (event.test) {
    console.log(`Test delivery ${id}`);
  } else if (event.truncated) {
    // The full body was over 65,536 bytes: fetch the rest with getTransaction(event.signature)
    console.log(`Large transaction ${event.signature} in slot ${event.slot}: ${event.err ? 'failed' : 'succeeded'} (${id})`);
  } else {
    const signature = event.transaction?.signatures?.[0];
    console.log(`Transaction ${signature} in slot ${event.slot}: ${event.meta?.err ? 'failed' : 'succeeded'} (${id})`);
  }
}

if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`Carbium webhook server listening on port ${PORT}`);
  });
}

module.exports = app;
