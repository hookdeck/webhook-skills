// Generated with: scalr-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// X-Signature is the lowercase hex HMAC-SHA256 digest: exactly 64 characters
const SIG_RE = /^[0-9a-f]{64}$/;

// RFC 7231 IMF-fixdate, the form Scalr sends: "Tue, 14 Nov 2023 22:13:20 GMT"
const DATE_RE =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * Verify a Scalr webhook signature.
 *
 * hex(HMAC-SHA256(secret_key, raw body + Date header)), with the raw body
 * FIRST and the Date header value appended directly after it (no separator).
 */
export function verifyScalrSignature(
  rawBody: Buffer,
  signature: string | null,
  date: string | null,
  secret: string | undefined
): boolean {
  if (!signature || !date || !secret || !SIG_RE.test(signature)) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([rawBody, Buffer.from(date, 'latin1')]))
    .digest('hex');

  try {
    // Both are 64 hex characters here; the try/catch guards any length mismatch
    return crypto.timingSafeEqual(Buffer.from(signature, 'latin1'), Buffer.from(expected, 'latin1'));
  } catch {
    return false;
  }
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original Date header.
 */
export function isDateFresh(
  date: string,
  toleranceSeconds: number | undefined,
  now: number = Date.now()
): boolean {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!DATE_RE.test(date)) {
    return false;
  }
  const sent = Date.parse(date);
  if (Number.isNaN(sent)) {
    return false;
  }
  return Math.abs(now - sent) <= toleranceSeconds * 1000;
}

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('x-signature');
  const date = request.headers.get('date');

  // Verify the signature before trusting the payload
  if (!verifyScalrSignature(rawBody, signature, date, process.env.SCALR_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isDateFresh(date!, Number(process.env.SCALR_WEBHOOK_TOLERANCE_SECONDS))) {
    console.error('Webhook Date header outside tolerance');
    return NextResponse.json({ error: 'Date outside tolerance' }, { status: 401 });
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

  const eventName = event['event-name'];
  const run = event.run || {};
  const workspace = event.workspace || {};
  console.log(`Received ${eventName} for run ${run.id} in workspace ${workspace.name}`);

  switch (eventName) {
    case 'run:completed':
      // The run finished successfully (run.status is e.g. "applied")
      console.log(`Run ${run.id} completed with status ${run.status}`);
      break;

    case 'run:errored':
      // The run stopped: an error in the code, a cancellation or a policy failure
      console.log(`Run ${run.id} errored with status ${run.status}: ${run.url}`);
      break;

    case 'run:needs_attention':
      // Someone must approve the plan or override a policy
      console.log(`Run ${run.id} needs attention: ${run.url}`);
      break;

    default:
      console.log(`Unhandled event: ${eventName}`);
  }

  return NextResponse.json({ received: true });
}
