// Generated with: walmart-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// Walmart Marketplace notifications are NOT signed. Each subscription can carry
// optional `authDetails`, and Walmart sends the credential in the header named by
// `authHeaderName` (Walmart's examples use `Authorization`). This route checks
// BASIC_AUTH: the Base64 of `userName:password`, with or without the `Basic `
// prefix (Walmart's supplier docs show the prefix; the Marketplace reference
// doesn't). OAUTH sends `Bearer <token>` from your own token URL; HMAC's
// encoding isn't published, so it isn't implemented here.

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Returns null when credentials aren't configured, so the caller fails closed. */
export function verifyWalmartBasicAuth(
  headerValue: string | null,
  user: string,
  pass: string
): boolean | null {
  if (!user || !pass) return null;
  if (!headerValue) return false;
  const expected = Buffer.from(`${user}:${pass}`).toString('base64');
  return safeEqual(headerValue.replace(/^basic\s+/i, '').trim(), expected);
}

type WalmartBody = {
  source?: { eventType?: string; eventId?: string; eventTime?: string };
  payload?: Record<string, any>;
};

/** source.eventType plus the sub-type ORDER_UPDATES, performance and MCS returns carry. */
export function describeEvent(body: WalmartBody) {
  const source = body.source ?? {};
  const payload = body.payload ?? {};
  const subType: string | null =
    payload.meta?.subEventType ??
    payload.subEventType ??
    payload.notificationType ??
    payload.header?.eventName ??
    null;
  return {
    eventType: source.eventType ?? null,
    eventId: source.eventId ?? null,
    subType,
    // Walmart's examples reuse one eventId across events: key on the type too.
    dedupeKey: [source.eventId, source.eventType, subType].filter(Boolean).join(':'),
    payload,
  };
}

export async function POST(request: NextRequest) {
  const headerName = (process.env.WALMART_AUTH_HEADER || 'authorization').toLowerCase();
  const ok = verifyWalmartBasicAuth(
    request.headers.get(headerName),
    process.env.WALMART_WEBHOOK_USERNAME || '',
    process.env.WALMART_WEBHOOK_PASSWORD || ''
  );
  if (ok === null) {
    return NextResponse.json({ error: 'Webhook credentials not configured' }, { status: 500 });
  }
  if (!ok) {
    return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
  }

  let body: WalmartBody;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const event = describeEvent(body);
  if (!event.eventType) {
    return NextResponse.json({ error: 'Missing source.eventType' }, { status: 400 });
  }

  // Your code: skip event.dedupeKey if already processed, store the body, then
  // return 2xx within Walmart's 3-second timeout and process from a queue.
  switch (event.eventType) {
    case 'ORDER_UPDATES':
      // subType: PO_CREATED, PO_LINE_AUTOCANCELLED, INTENT_TO_CANCEL or FRAUD_CANCEL
      break;
    case 'PO_CREATED':
    case 'PO_LINE_AUTOCANCELLED':
    case 'INTENT_TO_CANCEL':
      // Legacy standalone order events, removed on December 15, 2026.
      break;
    case 'SELLER_PERFORMANCE_NOTIFICATIONS':
      // subType: ALARMS or REPORT
      break;
    default:
      // Other and unknown event types: handle or ignore.
      break;
  }

  return NextResponse.json({ received: true }, { status: 200 });
}
