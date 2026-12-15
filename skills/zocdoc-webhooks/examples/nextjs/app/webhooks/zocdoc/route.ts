// Generated with: zocdoc-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// One webhook-signature entry: "v<version>:<44-char padded base64 of a 32-byte digest>"
const ENTRY_RE = /^v[0-9]+:([A-Za-z0-9+/]{43}=)$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Decode the shared key from the Zocdoc API team. The HMAC key is the
 * BASE64-DECODED key, not its text. Leading/trailing whitespace (e.g. a
 * trailing newline from a pasted key) is trimmed first; after that, only
 * canonical standard base64 is accepted: Node's decoder silently drops stray
 * characters and padding bits.
 */
export function decodeZocdocKey(rawKey: string | undefined): Buffer | null {
  const sharedKey = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!sharedKey || !BASE64_RE.test(sharedKey)) {
    return null;
  }
  const key = Buffer.from(sharedKey, 'base64');
  const unpadded = sharedKey.replace(/=+$/, '');
  if (key.length === 0 || key.toString('base64').replace(/=+$/, '') !== unpadded) {
    return null;
  }
  return key;
}

/**
 * Verify a Zocdoc webhook signature.
 *
 * webhook-signature is "v1:<base64>;v2:<base64>" (entries separated by semicolons).
 * Each entry is base64(HMAC-SHA256(base64-decoded key, "<webhook-timestamp>.<raw body>")).
 * The request is valid if any well-formed entry matches.
 */
export function verifyZocdocSignature(
  rawBody: Buffer,
  signatureHeader: string | null,
  timestamp: string | null,
  key: Buffer | null
): boolean {
  if (!signatureHeader || !timestamp || !key || key.length === 0) {
    return false;
  }

  // Signed message as bytes: exact timestamp header, '.', raw body
  const expected = crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('base64');
  const expectedBuf = Buffer.from(expected, 'latin1');

  let matched = false;
  for (const entry of signatureHeader.split(';')) {
    const m = ENTRY_RE.exec(entry);
    if (!m) continue; // ignore malformed entries; never decode unvalidated base64
    const candidate = Buffer.from(m[1], 'latin1');
    // Both are 44 ASCII characters, so lengths always match here
    if (candidate.length === expectedBuf.length && crypto.timingSafeEqual(candidate, expectedBuf)) {
      matched = true;
    }
  }
  return matched;
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * webhook-timestamp is Unix SECONDS.
 */
export function isTimestampFresh(
  timestamp: string,
  toleranceSeconds: number | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): boolean {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!/^\d+$/.test(timestamp)) {
    return false;
  }
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}

export async function POST(request: NextRequest) {
  const key = decodeZocdocKey(process.env.ZOCDOC_WEBHOOK_SECRET);
  if (!key) {
    console.error(
      'ZOCDOC_WEBHOOK_SECRET is missing or not canonical base64 ' +
        '(for a sandbox key, generate one with `openssl rand -base64 32`)'
    );
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('webhook-signature');
  const timestamp = request.headers.get('webhook-timestamp');

  // Verify the signature before trusting the payload
  if (!verifyZocdocSignature(rawBody, signature, timestamp, key)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(timestamp!, Number(process.env.ZOCDOC_WEBHOOK_TOLERANCE_SECONDS))) {
    console.error('Webhook timestamp outside tolerance');
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification
  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (event === null || typeof event !== 'object') {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // Zocdoc times out after 5 seconds: acknowledge fast, do slow work asynchronously.
  // Retries can redeliver a notification, so processing must be idempotent.
  switch (event.event_type) {
    case 'appointment_updated': {
      const appt = event.data?.appointment_data ?? {};
      // appointment_update_type: updated | cancelled | created
      console.log(
        `Appointment ${appt.appointment_id} ${appt.appointment_update_type}`,
        (appt.changed_attributes ?? []).map((a: { attribute_path: string }) => a.attribute_path)
      );
      break;
    }

    case 'insurance_plans_updated':
    case 'insurance_carriers_updated': {
      // changed_entities has insurance_plan_id or insurance_carrier_id per entry.
      // Re-fetch what you use (Get Insurance Plan); dedup on the entity id.
      const ids = (event.changed_entities ?? []).map(
        (e: { insurance_plan_id?: string; insurance_carrier_id?: string }) =>
          e.insurance_plan_id ?? e.insurance_carrier_id
      );
      console.log(`${event.event_type} (${event.event_id}):`, ids);
      break;
    }

    default:
      console.log(`Unhandled event type: ${event.event_type}`);
  }

  return NextResponse.json({ received: true });
}
