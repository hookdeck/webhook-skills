// Generated with: billit-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// s= is the lowercase hex HMAC-SHA256 digest: 64 hex characters
const SIG_RE = /^[0-9a-fA-F]{64}$/;
// t= is a Unix timestamp in seconds
const TS_RE = /^[0-9]+$/;

/**
 * Parse a Billit-Signature header: "t=<unix seconds>,s=<hex>".
 * Split on ',', then each part on its first '='. Values are kept exactly as sent.
 *
 * @param {string|undefined} header
 * @returns {{ timestamp: string, signatures: string[] } | null}
 */
function parseBillitSignature(header) {
  if (typeof header !== 'string' || header === '') {
    return null;
  }
  let timestamp = null;
  const signatures = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1);
    if (key === 't' && timestamp === null) timestamp = value;
    else if (key === 's') signatures.push(value);
  }
  if (timestamp === null || !TS_RE.test(timestamp) || signatures.length === 0) {
    return null;
  }
  return { timestamp, signatures };
}

/**
 * Verify a Billit webhook signature.
 *
 * hex(HMAC-SHA256(webhook Secret, "<t>." + raw body)), compared in constant time.
 *
 * @param {Buffer} rawBody - Raw request body bytes
 * @param {string|undefined} header - Billit-Signature header value
 * @param {string|undefined} secret - The Secret Billit returned when you created the webhook
 * @returns {boolean}
 */
function verifyBillitSignature(rawBody, header, secret) {
  if (!secret) {
    return false;
  }
  const parsed = parseBillitSignature(header);
  if (!parsed) {
    return false;
  }

  // Signed message as bytes: timestamp + "." + raw body, never re-serialized
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(parsed.timestamp, 'utf8'), Buffer.from('.', 'utf8'), rawBody]))
    .digest();

  return parsed.signatures.some((signature) => {
    // Validate the format before decoding: Buffer.from(x, 'hex') silently drops bad characters
    if (!SIG_RE.test(signature)) {
      return false;
    }
    const received = Buffer.from(signature, 'hex');
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  });
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original Billit-Signature header.
 * The timestamp is Unix SECONDS.
 */
function isTimestampFresh(timestamp, toleranceSeconds, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!TS_RE.test(timestamp)) {
    return false;
  }
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}

/**
 * Read the entity type, update type and id from a Billit payload.
 * Documented payloads use UpdatedEntityType / WebhookUpdateTypeTC / UpdatedEntityID;
 * the signature page's sample body uses EntityType / OrderID, so fall back to those.
 */
function describeBillitEvent(event) {
  const detail = event.EntityDetail && typeof event.EntityDetail === 'object' ? event.EntityDetail : {};
  const orderMessage = detail.OrderMessage && typeof detail.OrderMessage === 'object' ? detail.OrderMessage : {};
  const info = detail.AdditionalMessageInformation || detail.MessageAdditionalInformation || {};
  return {
    entityType: event.UpdatedEntityType ?? event.EntityType,
    updateType: event.WebhookUpdateTypeTC ?? event.UpdateType,
    entityId: event.UpdatedEntityID ?? event.OrderID,
    orderId: orderMessage.OrderID ?? detail.OrderID ?? event.OrderID,
    flowState: info.EInvoiceFlowState,
  };
}

app.post('/webhooks/billit',
  // Raw bytes for every content type: the signature covers the exact body
  express.raw({ type: '*/*' }),
  (req, res) => {
    const header = req.headers['billit-signature'];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    // Verify the signature before trusting the payload
    if (!verifyBillitSignature(rawBody, header, process.env.BILLIT_WEBHOOK_SECRET)) {
      console.error('Billit webhook signature verification failed');
      return res.status(401).send('Invalid signature');
    }

    const { timestamp } = parseBillitSignature(header);
    if (!isTimestampFresh(timestamp, Number(process.env.BILLIT_WEBHOOK_TOLERANCE_SECONDS))) {
      console.error('Billit webhook timestamp outside tolerance');
      return res.status(401).send('Timestamp outside tolerance');
    }

    // Parse only after verification
    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).send('Invalid JSON');
    }
    if (event === null || typeof event !== 'object' || Array.isArray(event)) {
      return res.status(400).send('Invalid payload');
    }

    const { entityType, updateType, entityId, orderId, flowState } = describeBillitEvent(event);
    console.log(`Received Billit ${entityType}/${updateType} (entity ${entityId})`);

    // Dispatch on entity type (Order | Message) and update type (I | U | D)
    switch (entityType) {
      case 'Order':
        if (updateType === 'I') {
          console.log(`Document ${entityId} created`);
        } else if (updateType === 'U') {
          // Order payloads are short: GET /v1/orders/{orderID} for the full document
          console.log(`Document ${entityId} updated`);
        } else if (updateType === 'D') {
          console.log(`Document ${entityId} deleted`);
        } else {
          console.log(`Unhandled Order update type: ${updateType}`);
        }
        break;

      case 'Message':
        // Transport status for a document (Peppol, SDI, email, ...), matched on OrderID
        console.log(`Message ${entityId} (${updateType}) for order ${orderId}: ${flowState ?? 'no flow state yet'}`);
        if (flowState === 'Refused') {
          console.log(`Order ${orderId} was refused`);
        }
        break;

      default:
        console.log(`Unhandled Billit entity type: ${entityType}`);
    }

    return res.status(200).json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = { app, parseBillitSignature, verifyBillitSignature, isTimestampFresh, describeBillitEvent };

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/billit`);
  });
}
