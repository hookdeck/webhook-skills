// Generated with: zernio-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// Events already handled. Use a database or cache with a unique index in production.
const processedEvents = new Set();

function safeEqual(received, expected) {
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * The HMAC key of a v2 webhook: the base64-decoded bytes after `whsec_`.
 * A secret you chose yourself that is not `whsec_` + base64 is used as text.
 */
function v2SigningKey(secret) {
  if (secret.startsWith('whsec_')) {
    try {
      return Buffer.from(atob(secret.slice('whsec_'.length)), 'latin1');
    } catch {
      // not base64: the whole secret is the key
    }
  }
  return Buffer.from(secret, 'utf8');
}

/**
 * v2 webhooks (Standard Webhooks): `webhook-signature` holds `v1,<base64>` entries, the
 * HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{raw body}`. The `v1` there is the
 * Standard Webhooks signature version, not the Zernio API version.
 */
function verifyV2Signature(rawBody, headers, secret) {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  const signatures = headers['webhook-signature'];
  if (!id || !timestamp || !signatures || !secret) return false;

  const key = v2SigningKey(secret);
  if (key.length === 0) return false;

  const expected = crypto
    .createHmac('sha256', key)
    .update(`${id}.${timestamp}.`)
    .update(rawBody)
    .digest('base64');

  return signatures
    .split(' ')
    .some((entry) => entry.startsWith('v1,') && safeEqual(entry.slice(3), expected));
}

/**
 * v1 webhooks: `X-Zernio-Signature` is the lowercase hex HMAC-SHA256 of the raw body,
 * keyed with the secret as text. `X-Late-Signature` is a legacy alias.
 */
function verifyV1Signature(rawBody, headers, secret) {
  const signature = headers['x-zernio-signature'] || headers['x-late-signature'];
  if (!signature || !secret) return false;

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeEqual(signature, expected);
}

function hasSignature(headers) {
  return Boolean(
    headers['webhook-signature'] || headers['x-zernio-signature'] || headers['x-late-signature']
  );
}

/**
 * Verify a Zernio webhook of either format.
 * @param {Buffer|string} rawBody - Raw request body
 * @param {Object} headers - Request headers, with lowercase names
 * @param {string} secret - The signing secret of the webhook
 * @returns {boolean}
 */
function verifyZernioWebhook(rawBody, headers, secret) {
  return headers['webhook-signature']
    ? verifyV2Signature(rawBody, headers, secret)
    : verifyV1Signature(rawBody, headers, secret);
}

/**
 * Optional replay protection for v2 webhooks, OFF by default: Hookdeck retries and replays
 * resend the original webhook-timestamp, so a fixed window would reject them.
 * Set ZERNIO_WEBHOOK_TOLERANCE_SECONDS (Zernio's docs use 300) to opt in.
 */
function isTimestampFresh(headers) {
  const tolerance = process.env.ZERNIO_WEBHOOK_TOLERANCE_SECONDS || '0';
  if (!/^\d+$/.test(tolerance)) {
    console.warn('ZERNIO_WEBHOOK_TOLERANCE_SECONDS is not a whole number; timestamp check is off');
    return true;
  }
  if (Number(tolerance) === 0 || !headers['webhook-signature']) return true;
  return Math.abs(Date.now() / 1000 - Number(headers['webhook-timestamp'])) <= Number(tolerance);
}

/** post.platform.* and post.tiktok.url_resolved name one platform entry in data.legId. */
function isAboutOneTarget(type, data) {
  return type.startsWith('post.platform.') || Boolean(data.legId);
}

/** The connected account a v2 event is about. A few events name it elsewhere in `data`. */
function v2AccountId(type, data, targets) {
  const object = data.object || {};
  if (/^(whatsapp\.)?account\./.test(type)) return object.id;
  if (isAboutOneTarget(type, data)) return targets[0]?.accountId;
  // a comment id is `{accountId}:{platformPostId}:{platformCommentId}`
  if (type === 'comment.received' || type === 'comment.updated') return object.id?.split(':')[0];
  return data.account?.id || data.accountId || object.accountId;
}

/** The platform entries of a v2 post event; other events have no such list. */
function v2Targets(type, data) {
  if (!type.startsWith('post.')) return [];
  return (data.object?.platforms || [])
    .filter((target) => !isAboutOneTarget(type, data) || target.id === data.legId)
    .map((target) => ({
      platform: target.platform,
      accountId: target.accountId,
      url: target.platformPostUrl,
      error: target.error?.message,
      errorCategory: target.error?.category,
    }));
}

/** v2: the resource is in `data.object`, and fields only the event knows sit beside it. */
function readV2Event(payload) {
  const data = payload.data || {};
  const object = data.object || {};
  const targets = v2Targets(payload.type, data);

  return {
    id: payload.id,
    type: payload.type,
    truncated: payload.dataTruncated === true,
    objectId: object.id,
    scheduledFor: object.scheduledFor,
    targets,
    accountId: v2AccountId(payload.type, data, targets),
    platform: object.platform || data.account?.platform,
    username: object.username,
    text: object.message,
    reason: data.reason,
  };
}

/** v1: each event has its own top-level objects (`post`, `message`, `comment`, `account`). */
function readV1Event(payload) {
  const { post, comment, account } = payload;
  // `message` and `platform` are objects on the events below and strings on a few others
  const message = typeof payload.message === 'object' ? payload.message : undefined;
  const target = typeof payload.platform === 'object' ? payload.platform : undefined;
  const targets = target
    ? [{ ...target, platform: target.name, accountId: account?.accountId }]
    : post?.platforms || [];

  return {
    id: payload.id,
    type: payload.event,
    truncated: payload.truncated === true,
    objectId: (comment || message || post)?.id || account?.accountId,
    scheduledFor: post?.scheduledFor,
    targets: targets.map((target) => ({
      platform: target.platform,
      accountId: target.accountId,
      url: target.publishedUrl,
      error: target.error,
      errorCategory: target.errorCategory,
    })),
    accountId: account?.accountId,
    platform: (comment || message || account)?.platform,
    username: account?.username,
    text: (comment || message)?.text,
    reason: account?.disconnectionType && {
      type: account.disconnectionType,
      message: account.reason,
    },
  };
}

/** Read a payload of either format into one shape. */
function readEvent(payload) {
  return payload.apiVersion === 2 ? readV2Event(payload) : readV1Event(payload);
}

/**
 * The same event has the id `3f0c1c2e-6c4a-...` in v1 and `evt_3f0c1c2e6c4a...` in v2.
 * One key for both keeps it from being handled twice while you run both webhooks.
 */
function dedupeKey(eventId) {
  return String(eventId).replace(/^evt_/, '').replaceAll('-', '');
}

app.post('/webhooks/zernio',
  // Raw body is required for signature verification. The default limit of 100kb is too small
  express.raw({ type: '*/*', limit: '1mb' }),
  (req, res) => {
    if (!hasSignature(req.headers)) {
      return res.status(401).send('No signature provided');
    }

    // req.body is undefined when the request has no body
    if (!verifyZernioWebhook(req.body || '', req.headers, process.env.ZERNIO_WEBHOOK_SECRET)) {
      console.error('Webhook signature verification failed');
      return res.status(400).send('Invalid signature');
    }

    if (!isTimestampFresh(req.headers)) {
      return res.status(400).send('Timestamp outside the tolerance');
    }

    // Parse the payload after verification
    let event;
    try {
      event = readEvent(JSON.parse(req.body.toString()));
    } catch {
      return res.status(400).send('Invalid JSON');
    }

    // Zernio delivers at least once, and the event id is stable across retries
    const key = dedupeKey(event.id);
    if (processedEvents.has(key)) {
      return res.status(200).send('Already processed');
    }
    processedEvents.add(key);

    console.log(`Received ${event.type} event (id: ${event.id})`);

    if (event.truncated) {
      console.log(`${event.type} arrived shortened: fetch ${event.objectId} from the API`);
      // TODO: Fetch the full resource before you use fields other than ids
    }

    switch (event.type) {
      case 'webhook.test':
        console.log('Test event received');
        break;

      case 'post.scheduled':
        console.log(`Post ${event.objectId} scheduled for ${event.scheduledFor}`);
        break;

      case 'post.published':
        console.log(`Post ${event.objectId} published`);
        // TODO: Store targets[].url, notify the author, etc.
        break;

      case 'post.partial':
        console.log(`Post ${event.objectId} published on some platforms only`);
        // TODO: Retry the failed targets
        break;

      case 'post.failed':
        console.log(`Post ${event.objectId} failed on every platform`);
        // TODO: Alert the author, inspect targets[].errorCategory
        break;

      case 'post.platform.published':
        console.log(`Post ${event.objectId} published on ${event.targets[0]?.platform}`);
        break;

      case 'post.platform.failed':
        console.log(`Post ${event.objectId} failed on ${event.targets[0]?.platform}: ${event.targets[0]?.error}`);
        break;

      case 'message.received':
        console.log(`Message on ${event.platform}: ${event.text}`);
        // TODO: Route to support, reply via the inbox API
        break;

      case 'comment.received':
        console.log(`Comment received on account ${event.accountId}: ${event.text}`);
        break;

      case 'account.connected':
        console.log(`Account connected: ${event.platform} @${event.username}`);
        break;

      case 'account.disconnected':
        console.log(`Account disconnected (${event.reason?.type}): ${event.reason?.message}`);
        // TODO: Prompt the user to reconnect
        break;

      default:
        console.log(`Unhandled event: ${event.type}`);
    }

    // Return 2xx within 5 seconds; do heavy work in the background
    res.status(200).send('OK');
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, verifyZernioWebhook, readEvent, processedEvents };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/zernio`);
  });
}
