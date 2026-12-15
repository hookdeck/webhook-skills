// Generated with: ghost-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// X-Ghost-Signature: "sha256=<64 lowercase hex chars>, t=<epoch ms>"
const SIGNATURE_FORMAT = /^sha256=([0-9a-f]{64}), t=(\d+)$/;

/**
 * Verify a Ghost webhook signature.
 *
 * Ghost signs the raw body with the millisecond timestamp appended directly after it
 * (no separator): hex(HMAC-SHA256(secret, rawBody + t)). The secret is used as UTF-8.
 */
function verifyGhostSignature(rawBody, signatureHeader, secret) {
  if (typeof signatureHeader !== 'string') return false;
  // Check the exact format first: 64 lowercase hex characters, digits-only timestamp
  const match = SIGNATURE_FORMAT.exec(signatureHeader);
  if (!match) return false;
  const [, signature, timestamp] = match;
  const expected = Buffer.from(
    crypto.createHmac('sha256', secret).update(rawBody).update(timestamp).digest('hex')
  );
  const received = Buffer.from(signature);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : 'unknown');
const EVENT_FORMAT = /^[a-z]+(\.[a-z]+)+$/;

/**
 * Name the event. Ghost 6.45+ puts it in the body's top-level `event` field, which is signed.
 * Older Ghost versions send no event name, so register one target URL per event, e.g.
 * /webhooks/ghost?event=post.published (the query string is not signed).
 */
function eventName(body, queryEvent) {
  if (typeof body.event === 'string' && EVENT_FORMAT.test(body.event)) return body.event;
  if (typeof queryEvent === 'string' && EVENT_FORMAT.test(queryEvent)) return queryEvent;
  return null;
}

// The body is keyed by resource: { post: { current, previous } }, { member: { ... } }, ...
function resourceOf(body, event) {
  const resource = event.split('.')[0];
  const wrapper = isObject(body[resource]) ? body[resource] : {};
  return {
    current: isObject(wrapper.current) ? wrapper.current : {},
    previous: isObject(wrapper.previous) ? wrapper.previous : {},
  };
}

// Every field of the body is untrusted: read through type checks, never assume a shape
function handleEvent(event, body) {
  if (event === null) {
    const resource = ['post', 'page', 'member', 'tag'].find((key) => isObject(body[key])) || 'unknown';
    console.log(`Ghost webhook without an event name (resource: ${resource}); add ?event=<event> to its target URL`);
    return;
  }
  const { current, previous } = resourceOf(body, event);
  switch (event) {
    case 'post.published':
    case 'post.added':
    case 'page.published':
      console.log(`${event}: "${text(current.title)}" ${text(current.url)}`);
      break;
    case 'post.deleted':
    case 'page.deleted':
      // On delete events, current is empty and previous holds the deleted resource
      console.log(`${event}: ${text(previous.id)} "${text(previous.title)}"`);
      break;
    case 'member.added':
    case 'member.edited':
      console.log(`${event}: ${text(current.email)} (${text(current.status)})`);
      break;
    case 'member.deleted':
      console.log(`member.deleted: ${text(previous.email)}`);
      break;
    case 'site.changed':
      // Fires on any content or settings change: a good trigger for static site rebuilds
      console.log('site.changed: rebuild the site');
      break;
    default:
      console.log(`Unhandled Ghost event: ${event}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/ghost', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.GHOST_WEBHOOK_SECRET;
  if (!secret) {
    console.error('GHOST_WEBHOOK_SECRET is not set');
    return res.status(500).send('Webhook secret not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyGhostSignature(rawBody, req.headers['x-ghost-signature'], secret)) {
    // Also what you get when the webhook has no secret: Ghost then sends no header
    console.error('Ghost webhook signature verification failed');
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

  handleEvent(eventName(body, req.query.event), body);

  // Ghost gives up after a 2-second request timeout: answer fast, do slow work async
  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Ghost webhook server listening on port ${port}`));
}

module.exports = { app, verifyGhostSignature, eventName, handleEvent };
