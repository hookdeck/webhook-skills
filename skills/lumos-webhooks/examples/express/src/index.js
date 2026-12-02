// Generated with: lumos-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config({ quiet: true });
const crypto = require('crypto');
const express = require('express');

const app = express();

/**
 * Constant-time comparison of two strings. timingSafeEqual throws on unequal
 * lengths, so check the lengths first (this only leaks the secret's length).
 */
function safeEqual(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/**
 * Compact JSON as Lumos's Python sample produces it: no whitespace between keys
 * and values, and non-ASCII characters escaped as \uXXXX (json.dumps default).
 */
function compactJson(rawBody) {
  return JSON.stringify(JSON.parse(rawBody)).replace(
    /[\u0080-\uffff]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
  );
}

/**
 * Verify X-Lumos-Webhook-Signature: `ts=<unix ms>,sig:v1=<hex>[,sig:v1=<hex>...]`.
 * Scheme v1 is the hex HMAC-SHA256 of `{ts}:{body as compact JSON}`, keyed with the
 * webhook's signing secret. A match on any sig:v1 value passes.
 */
function verifyLumosSignature(rawBody, header, secret) {
  if (!secret || typeof header !== 'string') return false;
  const [tsPart, ...sigParts] = header.split(',');
  if (!tsPart || !tsPart.startsWith('ts=') || !/^\d+$/.test(tsPart.slice(3))) return false;
  const signatures = sigParts.filter((p) => p.startsWith('sig:v1=')).map((p) => p.slice(7));
  if (signatures.length === 0) return false;

  let compact;
  try {
    compact = compactJson(rawBody);
  } catch {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${tsPart.slice(3)}:${compact}`, 'utf8')
    .digest('hex');
  return signatures.some((sig) => safeEqual(sig, expected));
}

/**
 * Optional custom header you add to the webhook in Lumos (for example an API key).
 * The header name is yours to choose (LUMOS_WEBHOOK_HEADER, default Authorization)
 * and the WHOLE value is compared with LUMOS_WEBHOOK_SECRET. No "Bearer " prefix is
 * stripped or parsed.
 */
function verifyLumosRequest(
  headers,
  headerName = process.env.LUMOS_WEBHOOK_HEADER || 'Authorization',
  secret = process.env.LUMOS_WEBHOOK_SECRET
) {
  if (!secret) return false; // never accept when unconfigured
  const received = headers[headerName.toLowerCase()]; // Node lowercases header names
  return typeof received === 'string' && received !== '' && safeEqual(received, secret);
}

/**
 * Every configured check must pass, and at least one must be configured:
 * LUMOS_WEBHOOK_SIGNING_SECRET (the signature) and/or LUMOS_WEBHOOK_SECRET (the header).
 */
function authenticate(headers, rawBody) {
  const signingSecret = process.env.LUMOS_WEBHOOK_SIGNING_SECRET;
  const headerSecret = process.env.LUMOS_WEBHOOK_SECRET;
  if (!signingSecret && !headerSecret) return false;
  if (signingSecret && !verifyLumosSignature(rawBody, headers['x-lumos-webhook-signature'], signingSecret)) {
    return false;
  }
  if (headerSecret && !verifyLumosRequest(headers)) return false;
  return true;
}

function handleWebhook(payload) {
  // SIEM webhook: one activity-log entry, type in event.event_type.
  if (payload.event && typeof payload.event === 'object') {
    const { event_type: eventType, event_hash: eventHash } = payload.event;
    switch (eventType) {
      case 'APP_STORE_APPROVE_ACCESS_REQUEST':
      case 'USER_OFFBOARDING_COMPLETE':
        console.log(`Lumos ${eventType} (${eventHash})`);
        // Your code: deduplicate on event_hash, then act on the entry
        break;
      default:
        console.log(`Ignoring Lumos ${eventType}`);
    }
    return;
  }
  // Provisioning or Deprovisioning webhook: no event name; each webhook has one type.
  const email = payload.target_user && payload.target_user.email;
  const app = payload.application && payload.application.app_id;
  const permissions = Array.isArray(payload.permissions) ? payload.permissions : [];
  console.log(`Lumos access change for ${email || 'unknown user'} on ${app || 'unknown app'}: ${permissions.length} permission(s)`);
  // Your code: grant or remove the listed permissions (or queue the work)
}

// Read the body raw (any content type) so the request is authenticated before parsing.
app.post('/webhooks/lumos', express.raw({ type: '*/*' }), (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  if (!authenticate(req.headers, raw)) {
    return res.status(401).json({ error: 'Invalid Lumos signature or webhook header' });
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return res.status(400).json({ error: 'Expected a JSON object' });
  }

  try {
    handleWebhook(payload);
  } catch (err) {
    console.error('Error handling Lumos webhook:', err);
    return res.status(500).json({ error: 'Handler error' });
  }

  // Provisioning and Deprovisioning webhooks count as successful only on a 204 or a
  // JSON `response` value; SIEM webhooks accept any 2xx. 204 works for all three.
  res.status(204).end();
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

module.exports = app;
module.exports.verifyLumosRequest = verifyLumosRequest;
module.exports.verifyLumosSignature = verifyLumosSignature;

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/lumos`);
  });
}
