// Generated with: camel-ai-webhooks skill
// https://github.com/hookdeck/webhook-skills

require('dotenv').config({ quiet: true });
const crypto = require('crypto');
const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;

// ---------------------------------------------------------------------------
// camelRun v2 webhooks are signed with a custom HMAC header:
//   X-CamelRun-Signature  t=<unixSeconds>,v1=<hmacSha256Hex>
//   X-CamelRun-Event      the event type (e.g. "run.completed")
//   X-CamelRun-Delivery   unique event id (evt_...), stable across retries
//   X-CamelRun-Timestamp  Unix seconds, matching `t` in the signature
//
// Signed content: `${t}.${rawBody}` — HMAC-SHA256, hex-encoded.
// The key is the endpoint's secret verbatim: there is no prefix to strip and
// nothing to base64-decode.
//
// This replaces the Standard Webhooks scheme camelRun v1 used (webhook-id /
// webhook-timestamp / webhook-signature with a base64 digest and a `whsec_`
// secret). v1 headers are not accepted here; see references/verification.md.
// ---------------------------------------------------------------------------

/** Default freshness window, matching camelAI's own reference verifier. */
const DEFAULT_MAX_AGE_SECONDS = 300;

/**
 * Parse `t=<unixSeconds>,v1=<hex>` into its parts.
 *
 * `t` is required to be a plain run of digits. camelAI's published verifier
 * reads it with Number() and then interpolates the result back into the signed
 * string, so restricting it to digits keeps this implementation byte-identical
 * to theirs for every value a real delivery can carry, with no room for a
 * numeric round-trip (`1e9`, `1700000000.0`) to change the signed content.
 *
 * @param {string | undefined | null} header - raw X-CamelRun-Signature value
 * @returns {{timestamp: string, signature: string} | null} null if malformed
 */
function parseSignatureHeader(header) {
  if (!header) return null;

  const parts = {};
  for (const part of header.split(',')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    parts[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }

  const timestamp = parts.t;
  const signature = parts.v1;
  if (!timestamp || !/^[0-9]+$/.test(timestamp) || !signature) return null;
  if (!/^[0-9a-fA-F]+$/.test(signature) || signature.length % 2 !== 0) return null;

  return { timestamp, signature };
}

/**
 * Verify a camelRun v2 delivery.
 *
 * Recomputes HMAC-SHA256 over `${t}.${rawBody}` and compares the hex digest in
 * constant time. The freshness window is configurable because Hookdeck retries
 * and replays resend the *original* timestamp: pass `maxAgeSeconds: null` to
 * drop the window entirely and rely on event-id dedupe instead.
 *
 * @param {string} rawBody - the exact body camelRun sent, before any parsing
 * @param {string | undefined | null} signatureHeader - X-CamelRun-Signature
 * @param {string} secret - the endpoint's signing secret, used verbatim
 * @param {{maxAgeSeconds?: number | null}} [options]
 * @returns {boolean} true only if the signature is valid and fresh enough
 */
function verifyCamelRunWebhook(
  rawBody,
  signatureHeader,
  secret = process.env.CAMEL_AI_WEBHOOK_SECRET,
  { maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS } = {}
) {
  const parsed = parseSignatureHeader(signatureHeader);
  if (!parsed || !secret) return false;

  const { timestamp, signature } = parsed;

  if (maxAgeSeconds !== null) {
    const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
    if (age > maxAgeSeconds) return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');

  const received = Buffer.from(signature, 'hex');
  const computed = Buffer.from(expected, 'hex');
  return received.length === computed.length && crypto.timingSafeEqual(received, computed);
}

// In-memory dedupe for the demo. Use Redis or your database in production.
// Delivery is at least once and the event id is stable across retries.
const processedEventIds = new Set();

function handleEvent(event) {
  const { type, data = {} } = event; // data fields vary by event type

  switch (type) {
    // --- Runs ----------------------------------------------------------------
    case 'run.completed':
      // data: { agentId, agentKey, runId, text, output, usage, filesChanged }
      console.log(`${type}: run ${data.runId} finished`);
      break;
    case 'run.failed': // data carries `error`
    case 'run.cancelled':
      console.log(`${type}: run ${data.runId}`);
      break;

    // --- Human input ---------------------------------------------------------
    case 'run.input_required':
      // A run paused for human approval, a question, or MCP elicitation.
      console.log(`${type}: run ${data.runId} is waiting on input`);
      break;

    // --- Dreaming (memory consolidation) -------------------------------------
    case 'agent.dream_completed':
      console.log(`${type}: agent ${data.agentId} consolidated memory`);
      break;

    // --- Voice ---------------------------------------------------------------
    case 'voice.session.started':
    case 'voice.utterance':
    case 'voice.agent.replied':
    case 'voice.session.ended':
      console.log(`${type}: ${JSON.stringify(data)}`);
      break;

    // --- Usage ---------------------------------------------------------------
    case 'usage.recorded':
      console.log(`Usage recorded: ${JSON.stringify(data)}`);
      break;

    default:
      // v1 types (run.started, input.requested, billing.*, end_user.credit.*)
      // are no longer documented and should not arrive on a v2 endpoint.
      console.log(`Unhandled camelRun event type: ${type}`);
  }
}

// camelRun webhook endpoint. express.raw({ type: '*/*' }) keeps the exact bytes
// for the HMAC whatever Content-Type arrives; express.json() would re-serialise
// the body and break verification. Parse only after the check.
app.post('/webhooks/camel-ai', express.raw({ type: '*/*' }), (req, res) => {
  // Fail closed: never accept unverified deliveries because a secret is missing.
  if (!process.env.CAMEL_AI_WEBHOOK_SECRET) {
    console.error('CAMEL_AI_WEBHOOK_SECRET is not set; rejecting delivery');
    return res.status(500).json({ error: 'Webhook secret not configured' });
  }

  const signatureHeader = req.get('x-camelrun-signature');
  if (!signatureHeader) {
    return res.status(400).json({ error: 'Missing X-CamelRun-Signature header' });
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';

  if (!verifyCamelRunWebhook(rawBody, signatureHeader)) {
    console.error('camelRun webhook verification failed');
    return res.status(400).json({ error: 'Invalid signature' });
  }

  // Parse only after the signature checks out.
  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  // A correctly signed but non-object body is not an event envelope.
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return res.status(400).json({ error: 'Invalid payload' });
  }

  // Retries reuse the same event id; acknowledge duplicates with 200.
  const eventId = event.id || req.get('x-camelrun-delivery');
  if (processedEventIds.has(eventId)) {
    return res.status(200).json({ received: true, duplicate: true });
  }

  try {
    // Return a 2xx quickly and process heavy work asynchronously: in
    // production, enqueue here. Retries can reorder, so order by
    // event.createdAt (Unix MILLISECONDS in v2), not arrival.
    handleEvent(event);
    processedEventIds.add(eventId);
  } catch (err) {
    console.error('Error handling camelRun event:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }

  return res.status(200).json({ received: true });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

let server;
if (require.main === module) {
  server = app.listen(PORT, () => {
    console.log(`camelAI webhook server listening on port ${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/camel-ai`);
  });
}

module.exports = { app, server, verifyCamelRunWebhook, parseSignatureHeader };
