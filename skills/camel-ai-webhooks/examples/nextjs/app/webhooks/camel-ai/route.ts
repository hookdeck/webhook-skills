// Generated with: camel-ai-webhooks skill
// https://github.com/hookdeck/webhook-skills

import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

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

interface CamelRunEvent {
  id: string; // evt_..., also the X-CamelRun-Delivery header
  type: string; // e.g. "run.completed"
  tenantId: string; // tnt_...
  createdAt: number; // Unix MILLISECONDS
  data: Record<string, any>;
}

/**
 * Parse `t=<unixSeconds>,v1=<hex>` into its parts.
 *
 * `t` is required to be a plain run of digits. camelAI's published verifier
 * reads it with Number() and then interpolates the result back into the signed
 * string, so restricting it to digits keeps this implementation byte-identical
 * to theirs for every value a real delivery can carry, with no room for a
 * numeric round-trip (`1e9`, `1700000000.0`) to change the signed content.
 */
export function parseSignatureHeader(
  header: string | null
): { timestamp: string; signature: string } | null {
  if (!header) return null;

  const parts: Record<string, string> = {};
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
 */
export function verifyCamelRunWebhook(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
  { maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS }: { maxAgeSeconds?: number | null } = {}
): boolean {
  const parsed = parseSignatureHeader(signatureHeader);
  if (!parsed || !secret) return false;

  const { timestamp, signature } = parsed;

  if (maxAgeSeconds !== null) {
    const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
    if (age > maxAgeSeconds) return false;
  }

  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');

  const received = Buffer.from(signature, 'hex');
  const computed = Buffer.from(expected, 'hex');
  return received.length === computed.length && timingSafeEqual(received, computed);
}

// In-memory dedupe for the demo. Use Redis or your database in production.
// Delivery is at least once and the event id is stable across retries.
const processedEventIds = new Set<string>();

function handleEvent(event: CamelRunEvent): void {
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

export async function POST(request: Request) {
  // Fail closed: never accept unverified deliveries because a secret is missing.
  const secret = process.env.CAMEL_AI_WEBHOOK_SECRET;
  if (!secret) {
    console.error('CAMEL_AI_WEBHOOK_SECRET is not set; rejecting delivery');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  const signatureHeader = request.headers.get('x-camelrun-signature');
  if (!signatureHeader) {
    return NextResponse.json({ error: 'Missing X-CamelRun-Signature header' }, { status: 400 });
  }

  // request.text() gives the exact bytes camelRun sent; parse only after verifying.
  const rawBody = await request.text();

  if (!verifyCamelRunWebhook(rawBody, signatureHeader, secret)) {
    console.error('camelRun webhook verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  let event: CamelRunEvent;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  // A correctly signed but non-object body is not an event envelope.
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // Retries reuse the same event id; acknowledge duplicates with 200.
  const eventId = event.id || request.headers.get('x-camelrun-delivery') || '';
  if (processedEventIds.has(eventId)) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  try {
    // Return a 2xx quickly and process heavy work asynchronously: in
    // production, enqueue here. Retries can reorder, so order by
    // event.createdAt (Unix MILLISECONDS in v2), not arrival.
    handleEvent(event);
    processedEventIds.add(eventId);
  } catch (err) {
    console.error('Error handling camelRun event:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
