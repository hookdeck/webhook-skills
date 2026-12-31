// Generated with: zumpo-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const { constructWebhookEvent, ZumpoSignatureError } = require('@zumpo/sdk');

const app = express();

// Event ids already handled. Use a database or cache with a unique index in production.
const processedEvents = new Set();

/**
 * Route a verified Zumpo event (`zumpo` payload format: {id, type, createdAt, data}).
 * Every field of `data` is optional: Zumpo leaves out what the platform did not report.
 */
function handleZumpoEvent(event) {
  const data = event.data || {};

  if (event.test) {
    // Sample event from POST /v1/webhooks/test: placeholder ids, real signature
    console.log(`Test sample of ${event.type}`);
  }
  if (event.truncated) {
    // Long text was shortened to fit the size limit: re-read the resource from the API
    console.log(`Event ${event.id} was truncated; fetch the full resource from the API`);
  }

  switch (event.type) {
    case 'webhook.test':
      // Endpoint verification request, or POST /v1/webhooks/test without `event`.
      // Not a subscribable event: just verify it and answer 2xx.
      console.log('Zumpo endpoint verification / test delivery');
      break;

    case 'post.scheduled':
      console.log(`Post ${data.postId} scheduled for ${data.scheduledFor}`);
      break;

    case 'post.published':
      console.log(`Post ${data.postId} published (status: ${data.status})`);
      // TODO: Mark the post live, notify the author, etc.
      break;

    case 'post.partial':
      console.log(`Post ${data.postId} published on some platforms only`);
      // TODO: Inspect the post's targets and retry the failed ones
      break;

    case 'post.failed':
      console.log(`Post ${data.postId} failed (status: ${data.status})`);
      // TODO: Alert the author
      break;

    case 'post.platform.published':
      console.log(`Post ${data.postId} published on ${data.platform} (${data.platformPostId})`);
      break;

    case 'post.platform.failed':
      console.log(`Post ${data.postId} failed on ${data.platform}: ${data.errorCode}`);
      break;

    case 'comment.received':
      // Comments written by the connected account itself are delivered too.
      // Skip them before replying automatically, or you will answer yourself.
      if (data.isOwnAccount === true) {
        console.log(`Skipping own comment ${data.platformCommentId}`);
        break;
      }
      console.log(`Comment on ${data.platform} from ${data.senderDisplayName}: ${data.text}`);
      // TODO: Route to moderation, auto-reply, etc.
      break;

    case 'message.received':
      console.log(`DM on ${data.platform}: ${data.text}`);
      // TODO: Route to the inbox / support tooling
      break;

    case 'account.connected':
      console.log(`Account connected: ${data.platform} @${data.username}`);
      break;

    case 'account.disconnected':
      console.log(`Account disconnected (${data.disconnectionType}): ${data.reason}`);
      // TODO: Prompt the user to reconnect
      break;

    default:
      // Zumpo has 154 subscribable event types; acknowledge the ones you don't handle
      console.log(`Unhandled event: ${event.type}`);
  }
}

// Raw body is required: the signature covers the exact bytes Zumpo sent,
// so parse JSON only after the signature checks out.
app.post('/webhooks/zumpo', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.ZUMPO_WEBHOOK_SECRET;
  if (!secret) {
    console.error('ZUMPO_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';

  let event;
  try {
    // Checks x-zumpo-signature = hex HMAC-SHA256(secret, `${x-zumpo-timestamp}.${rawBody}`),
    // enforces a 5-minute window in both directions, then parses the JSON.
    event = constructWebhookEvent({ rawBody, headers: req.headers, secret });
  } catch (err) {
    if (err instanceof ZumpoSignatureError) {
      // 400, like Zumpo's own sample: a retry would fail the same way, and any
      // 4xx other than 408/429 is final, so Zumpo will not keep retrying.
      console.error(`Zumpo webhook rejected: ${err.message}`);
      return res.status(400).send('Invalid signature');
    }
    throw err;
  }

  // Retries and redeliveries reuse the event id (body `id` === x-zumpo-event-id).
  // Dedupe on the id, never on contents: two different events can carry identical data.
  if (processedEvents.has(event.id)) {
    return res.status(200).send('Already processed');
  }
  processedEvents.add(event.id);

  console.log(`Received ${event.type} (id: ${event.id})`);
  handleZumpoEvent(event);

  // Acknowledge quickly; do slow work in a queue. Holding the connection open
  // is the usual cause of spurious retries.
  res.status(200).send('OK');
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

module.exports = { app, processedEvents };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/zumpo`);
  });
}
