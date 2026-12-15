// Generated with: frame-io-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// X-Frameio-Signature is "v0=" followed by a 64-character hex HMAC-SHA256 digest
const SIG_RE = /^v0=[0-9a-fA-F]{64}$/;

/**
 * Verify a Frame.io webhook signature.
 *
 * X-Frameio-Signature = "v0=" + hex(HMAC-SHA256(secret, "v0:" + timestamp + ":" + raw body))
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string} signature - X-Frameio-Signature header value
 * @param {string} timestamp - X-Frameio-Request-Timestamp header value (Unix seconds)
 * @param {string} secret - The webhook's signing secret
 * @returns {boolean}
 */
function verifyFrameioSignature(rawBody, signature, timestamp, secret) {
  // Validate the format before decoding anything
  if (!signature || !timestamp || !secret || !SIG_RE.test(signature)) {
    return false;
  }

  // Build the signed message as bytes: the header value exactly as received
  // (Node exposes header bytes as latin1), then the raw body untouched
  const message = Buffer.concat([
    Buffer.from('v0:', 'utf8'),
    Buffer.from(timestamp, 'latin1'),
    Buffer.from(':', 'utf8'),
    rawBody,
  ]);
  const expected = crypto.createHmac('sha256', secret).update(message).digest();
  const received = Buffer.from(signature.slice(3), 'hex');

  try {
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  } catch {
    return false;
  }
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

app.post('/webhooks/frame-io',
  // Raw bytes for any content type: the signature covers the exact body
  express.raw({ type: '*/*' }),
  (req, res) => {
    const signature = req.headers['x-frameio-signature'];
    const timestamp = req.headers['x-frameio-request-timestamp'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyFrameioSignature(rawBody, signature, timestamp, process.env.FRAME_IO_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    if (!isTimestampFresh(timestamp, Number(process.env.FRAME_IO_WEBHOOK_TOLERANCE_SECONDS))) {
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

    const { type, resource, workspace, project } = event;
    console.log(
      `Received ${type} for ${resource?.type} ${resource?.id} ` +
      `(workspace ${workspace?.id}, project ${project?.id})`
    );

    // Payloads carry only IDs: fetch details from the Frame.io V4 API if you need them
    switch (type) {
      case 'file.created':
        // Fires before the upload finishes; wait for file.upload.completed or file.ready
        console.log(`File ${resource?.id} created`);
        break;

      case 'file.upload.completed':
        console.log(`File ${resource?.id} finished uploading`);
        break;

      case 'file.ready':
        // All transcodes are done: safe to fetch media links
        console.log(`File ${resource?.id} is ready`);
        break;

      case 'comment.created':
        console.log(`Comment ${resource?.id} created`);
        break;

      default:
        // file.updated, folder.*, project.*, share.*, metadata.value.updated and anything new
        console.log(`Unhandled event type: ${type}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyFrameioSignature, isTimestampFresh };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/frame-io`);
  });
}
