// Generated with: outline-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// Outline-Signature: t=<unix milliseconds>,s=<64-char hex HMAC-SHA256>
const SIGNATURE_RE = /^t=([0-9]+),s=([0-9a-fA-F]{64})$/;

/**
 * Verify an Outline webhook signature.
 *
 * s = hex(HMAC-SHA256(signing secret, `${t}.` + raw body)).
 * The timestamp check is off unless toleranceSeconds > 0, because Hookdeck
 * retries and replays resend the original timestamp. t is Unix MILLISECONDS.
 */
export function verifyOutlineSignature(
  rawBody: Buffer,
  header: string | null | undefined,
  secret: string | undefined,
  toleranceSeconds: number = 0,
  now: number = Date.now()
): { valid: boolean; error?: string } {
  if (!secret) return { valid: false, error: 'Webhook secret not configured' };
  if (!header) return { valid: false, error: 'Missing Outline-Signature header' };

  // Validate the format before touching the signature
  const match = SIGNATURE_RE.exec(header);
  if (!match) return { valid: false, error: 'Malformed Outline-Signature header' };
  const timestamp = match[1];
  const signature = match[2];

  // Signed message as bytes: the header's t value, a literal ".", then the raw body
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), rawBody]))
    .digest('hex');

  const received = Buffer.from(signature.toLowerCase(), 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  if (received.length !== computed.length || !crypto.timingSafeEqual(received, computed)) {
    return { valid: false, error: 'Invalid signature' };
  }

  // Optional replay protection
  if (toleranceSeconds > 0 && Math.abs(now - Number(timestamp)) > toleranceSeconds * 1000) {
    return { valid: false, error: 'Timestamp outside tolerance' };
  }

  return { valid: true };
}

export async function POST(request: NextRequest) {
  const secret = process.env.OUTLINE_WEBHOOK_SECRET;
  if (!secret) {
    console.error('OUTLINE_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const tolerance = Number(process.env.OUTLINE_WEBHOOK_TOLERANCE_SECONDS) || 0;
  const result = verifyOutlineSignature(rawBody, request.headers.get('outline-signature'), secret, tolerance);
  if (!result.valid) {
    console.error(`Webhook verification failed: ${result.error}`);
    return NextResponse.json({ error: result.error }, { status: 401 });
  }

  // Parse only after verification
  let delivery: any;
  try {
    delivery = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (delivery === null || typeof delivery !== 'object') {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // `id` is the delivery id: use it to deduplicate
  const { id, event, actorId, payload } = delivery;
  const objectId = payload?.id;
  const model = payload?.model ?? null; // null if the object no longer exists
  console.log(`Received ${event} (delivery ${id}, actor ${actorId}, object ${objectId})`);

  switch (event) {
    case 'documents.create':
      console.log(`Document created: ${model?.title ?? objectId}`);
      break;

    case 'documents.publish':
      // e.g. announce the document or add it to a search index
      console.log(`Document published: ${model?.title ?? objectId}`);
      break;

    case 'documents.update':
      // e.g. re-index model.text
      console.log(`Document updated: ${model?.title ?? objectId}`);
      break;

    case 'documents.delete':
      console.log(`Document moved to trash: ${objectId}`);
      break;

    case 'collections.create':
      console.log(`Collection created: ${model?.name ?? objectId}`);
      break;

    case 'comments.create':
      console.log(`Comment ${objectId} added to document ${model?.documentId}`);
      break;

    default:
      console.log(`Unhandled event type: ${event}`);
  }

  // Respond within Outline's 5-second timeout; do heavy work asynchronously
  return NextResponse.json({ received: true });
}
