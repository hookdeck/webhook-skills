require('dotenv').config({ quiet: true });
const crypto = require('crypto');
const express = require('express');

const app = express();

// Ampost signs `<Ampost-Timestamp>.<raw body>` with HMAC-SHA256 (hex) and sends it as
// `sha256=<hex>`. The key is the whole webhook secret (including whsec_) used as-is.
// This is NOT Standard Webhooks: nothing is base64-decoded.
function verifyAmpostSignature(rawBody, signature, timestamp, secret) {
  if (!signature || !timestamp || !secret) return false;

  const hex = signature.startsWith('sha256=') ? signature.slice(7) : signature;
  // Validate length and alphabet before decoding: Buffer.from(x, 'hex') drops bad characters
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return false;

  // Signed message as bytes: timestamp header (latin1), ".", raw body bytes
  const signed = Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]);
  const expected = crypto.createHmac('sha256', secret).update(signed).digest();
  const received = Buffer.from(hex.toLowerCase(), 'hex');

  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

// Opt-in replay window. Off by default: Hookdeck retries and replays keep the original timestamp.
function timestampWithinTolerance(timestamp, toleranceSeconds) {
  if (!toleranceSeconds) return true;
  if (!/^\d+$/.test(timestamp)) return false;
  return Math.abs(Date.now() / 1000 - Number(timestamp)) <= toleranceSeconds;
}

// Read raw bytes for any content type: the exact bytes are what was signed.
app.post('/webhooks/ampost', express.raw({ type: '*/*' }), (req, res) => {
  const signature = req.get('ampost-signature');
  const timestamp = req.get('ampost-timestamp');

  if (
    !Buffer.isBuffer(req.body) ||
    !verifyAmpostSignature(req.body, signature, timestamp, process.env.AMPOST_WEBHOOK_SECRET)
  ) {
    return res.status(401).send('Invalid signature');
  }

  const tolerance = Number(process.env.AMPOST_WEBHOOK_TOLERANCE_SECONDS) || 0;
  if (!timestampWithinTolerance(timestamp, tolerance)) {
    return res.status(401).send('Timestamp outside tolerance');
  }

  // Parse only after verification
  let payload;
  try {
    payload = JSON.parse(req.body.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  if (payload === null || typeof payload !== 'object') {
    return res.status(400).send('Invalid payload');
  }

  // Ampost-Event-Id equals payload.id and stays the same on retries and redeliveries:
  // store it and skip ids you have already handled.
  const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
  const post = data.post || {};
  const platformPost = data.platformPost || {};
  const account = data.account || {};

  switch (payload.type) {
    case 'post.published':
    case 'post.partial':
    case 'post.failed':
      console.log(`Post ${post.id} finished: ${payload.type} (${post.status})`);
      break;
    case 'post.platform.published':
      console.log(`Post ${post.id} live on ${platformPost.platform}: ${platformPost.publishedUrl}`);
      break;
    case 'post.platform.failed':
      console.log(`Post ${post.id} failed on ${platformPost.platform}: ${platformPost.error && platformPost.error.code}`);
      break;
    case 'account.needs_reconnect':
    case 'account.disconnected':
      console.log(`Account ${account.platform} ${account.username}: ${payload.type}`);
      break;
    case 'webhook.test':
      console.log('Ampost test event received');
      break;
    default:
      console.log(`Unhandled event: ${payload.type}`);
  }

  res.status(200).json({ received: true });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Server running on http://localhost:${port}`));
}

module.exports = app;
