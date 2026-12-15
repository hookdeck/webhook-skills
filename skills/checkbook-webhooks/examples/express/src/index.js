// Generated with: checkbook-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const express = require('express');
const crypto = require('crypto');

const app = express();

// signature: nonce=<nonce>,signature=<64 lowercase hex>, with optional whitespace after the comma.
// The nonce is printable ASCII without a comma; the signature is a hex SHA-256 HMAC.
const SIGNATURE_HEADER_FORMAT = /^nonce=([\x21-\x2b\x2d-\x7e]{1,256}),[ \t]*signature=([0-9a-f]{64})$/;

function parseSignatureHeader(header) {
  if (typeof header !== 'string') return null;
  const match = SIGNATURE_HEADER_FORMAT.exec(header);
  return match ? { nonce: match[1], signature: match[2] } : null;
}

/**
 * Verify a Checkbook webhook signature.
 *
 * Checkbook sends `signature: nonce=<nonce>,signature=<hex>`. The hex is the HMAC-SHA256 of the
 * raw request body bytes followed directly by the nonce, keyed with the webhook key (UTF-8 text).
 */
function verifyCheckbookSignature(rawBody, header, webhookKey) {
  // Validate the format first; never decode an unvalidated value
  const parsed = parseSignatureHeader(header);
  if (!parsed) return false;
  const expected = Buffer.from(
    crypto.createHmac('sha256', webhookKey).update(rawBody).update(parsed.nonce, 'utf8').digest('hex')
  );
  const received = Buffer.from(parsed.signature);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value) => (typeof value === 'string' ? value : undefined);

// Checkbook names the object in `type`; most webhooks report a new `status` for object `id`
function handleEvent(body) {
  const type = str(body.type);
  const id = str(body.id) || 'unknown';
  const status = str(body.status) || 'unknown';
  switch (type) {
    case 'CHECK': {
      // A payment changed status (IN_PROCESS, PAID, FAILED, PRINTED, VOID, EXPIRED, MAILED, REFUNDED)
      const rail = str(body.deposit_option);
      console.log(`Payment ${id} is ${status}${rail ? ` via ${rail}` : ''}`);
      break;
    }
    case 'INVOICE':
      console.log(`Invoice ${id} is ${status}`);
      break;
    case 'ACCOUNT':
      console.log(`Bank account ${id} is ${status}`);
      break;
    case 'PREFUND_ACCOUNT': {
      // Funds were applied to a wallet: amount and new balance, no status
      const amount = typeof body.amount === 'number' ? body.amount : 'unknown';
      const balance = typeof body.balance === 'number' ? body.balance : 'unknown';
      console.log(`Wallet ${id} received ${amount} (balance ${balance})`);
      break;
    }
    case 'CHECKBOOK':
      console.log(`Checkbook order ${id} is ${status}`);
      break;
    case 'USER':
      console.log(`User ${id} is ${status}`);
      break;
    default:
      console.log(`Unhandled Checkbook webhook type: ${type || '(none)'}`);
  }
}

// Read the raw body for ANY content type so the exact bytes are verified before parsing
app.post('/webhooks/checkbook', express.raw({ type: '*/*' }), (req, res) => {
  const webhookKey = process.env.CHECKBOOK_WEBHOOK_KEY;
  if (!webhookKey) {
    console.error('CHECKBOOK_WEBHOOK_KEY is not set');
    return res.status(500).send('Webhook key not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyCheckbookSignature(rawBody, req.headers['signature'], webhookKey)) {
    console.error('Checkbook webhook signature verification failed');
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

  // No event id is sent: dedupe on type + id + status (+ event_ts when present)
  handleEvent(body);

  // Respond 2xx within 10 seconds; do slow work asynchronously
  res.json({ received: true });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Checkbook webhook server listening on port ${port}`));
}

module.exports = { app, verifyCheckbookSignature, parseSignatureHeader, handleEvent };
