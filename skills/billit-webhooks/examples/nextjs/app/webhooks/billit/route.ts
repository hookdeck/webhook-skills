// Generated with: billit-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// s= is the lowercase hex HMAC-SHA256 digest: 64 hex characters
const SIG_RE = /^[0-9a-fA-F]{64}$/;
// t= is a Unix timestamp in seconds
const TS_RE = /^[0-9]+$/;

/**
 * Parse a Billit-Signature header: "t=<unix seconds>,s=<hex>".
 * Split on ',', then each part on its first '='. Values are kept exactly as sent.
 */
export function parseBillitSignature(
  header: string | null | undefined
): { timestamp: string; signatures: string[] } | null {
  if (typeof header !== 'string' || header === '') {
    return null;
  }
  let timestamp: string | null = null;
  const signatures: string[] = [];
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
 */
export function verifyBillitSignature(
  rawBody: Buffer,
  header: string | null | undefined,
  secret: string | undefined
): boolean {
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
export function isTimestampFresh(
  timestamp: string,
  toleranceSeconds: number | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): boolean {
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
export function describeBillitEvent(event: Record<string, any>) {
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

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const header = request.headers.get('billit-signature');

  // Verify the signature before trusting the payload
  if (!verifyBillitSignature(rawBody, header, process.env.BILLIT_WEBHOOK_SECRET)) {
    console.error('Billit webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const parsed = parseBillitSignature(header);
  if (!parsed || !isTimestampFresh(parsed.timestamp, Number(process.env.BILLIT_WEBHOOK_TOLERANCE_SECONDS))) {
    console.error('Billit webhook timestamp outside tolerance');
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification
  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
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

  return NextResponse.json({ received: true });
}
