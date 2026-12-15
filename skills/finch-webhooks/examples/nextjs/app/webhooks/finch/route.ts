// Generated with: finch-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// Each Finch-Signature entry is "v1," + the 44-character padded base64 of a 32-byte digest
const SIG_RE = /^[A-Za-z0-9+/]{43}=$/;
const SECRET_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Decode the Finch webhook secret into the HMAC key bytes.
 * The secret is base64; an optional whsec_ prefix is stripped first.
 * Returns null when the secret is missing or not valid base64.
 */
export function decodeFinchSecret(secret: string | undefined): Buffer | null {
  if (!secret) return null;
  const encoded = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  if (!encoded || !SECRET_RE.test(encoded)) return null;
  return Buffer.from(encoded, 'base64');
}

/**
 * Verify a Finch webhook signature.
 *
 * base64(HMAC-SHA256(base64decode(secret), "<Finch-Event-Id>.<Finch-Timestamp>.<raw body>")).
 * Finch-Signature is a space-separated list of "<version>,<base64>" entries (several during
 * a secret rotation); the webhook is valid if any v1 entry matches.
 */
export function verifyFinchSignature(
  rawBody: Buffer,
  eventId: string | null,
  timestamp: string | null,
  signatureHeader: string | null,
  secret: string | undefined
): boolean {
  if (!eventId || !timestamp || !signatureHeader) return false;
  const key = decodeFinchSecret(secret);
  if (!key || key.length === 0) return false;

  // Header values exactly as received (Headers exposes header bytes as latin1 strings)
  const signedContent = Buffer.concat([
    Buffer.from(eventId, 'latin1'),
    Buffer.from('.', 'utf8'),
    Buffer.from(timestamp, 'latin1'),
    Buffer.from('.', 'utf8'),
    rawBody,
  ]);
  const expected = Buffer.from(
    crypto.createHmac('sha256', key).update(signedContent).digest('base64'),
    'latin1'
  );

  return signatureHeader.split(' ').some((entry) => {
    const comma = entry.indexOf(',');
    if (comma === -1 || entry.slice(0, comma) !== 'v1') return false; // skip other versions
    const signature = entry.slice(comma + 1);
    if (!SIG_RE.test(signature)) return false; // validate format before comparing
    const candidate = Buffer.from(signature, 'latin1');
    try {
      return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
    } catch {
      return false;
    }
  });
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original Finch-Timestamp.
 * The timestamp is Unix SECONDS.
 */
export function isTimestampFresh(
  timestamp: string,
  toleranceSeconds: number | undefined,
  nowSeconds: number = Date.now() / 1000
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
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const eventId = request.headers.get('finch-event-id');
  const timestamp = request.headers.get('finch-timestamp');
  const signatureHeader = request.headers.get('finch-signature');

  // Verify the signature before trusting the payload
  if (!verifyFinchSignature(rawBody, eventId, timestamp, signatureHeader, process.env.FINCH_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(timestamp!, Number(process.env.FINCH_WEBHOOK_TOLERANCE_SECONDS))) {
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

  // Finch can deliver the same event more than once: dedupe on Finch-Event-Id
  const eventType = event.event_type;
  const data = event.data || {};
  console.log(`Received ${eventType} (${eventId}) for connection ${event.connection_id}`);

  const resource = typeof eventType === 'string' ? eventType.split('.')[0] : '';

  if (eventType === 'account.updated') {
    // data.status: pending, processing, connected, reauth, error_permissions, ...
    console.log(`Connection status is now ${data.status}`);
    if (data.status === 'reauth') {
      // Prompt the employer to re-authenticate through Finch Connect
    }
  } else if (
    eventType === 'job.initial_data_sync_org.succeeded' ||
    eventType === 'job.initial_data_sync_payroll.succeeded'
  ) {
    // Initial sync is done: start reading the org or payroll endpoints
    console.log(`Initial data sync finished (job ${data.job_id})`);
  } else if (resource === 'job' && eventType.endsWith('.completed')) {
    // job.data_sync_all.completed, job.benefit_enroll.completed, ...
    // Fires on success AND failure: fetch the job to see its outcome
    console.log(`Job ${data.job_id} completed; check ${data.job_url}`);
  } else if (['directory', 'employment', 'individual'].includes(resource)) {
    // {resource}.created / .updated / .deleted for one individual
    console.log(`${eventType}: re-fetch individual ${data.individual_id}`);
  } else if (resource === 'payment' || resource === 'pay_statement') {
    // payment.* carries payment_id + pay_date; pay_statement.* carries payment_id + individual_id
    console.log(`${eventType}: re-fetch payment ${data.payment_id}`);
  } else if (eventType === 'company.updated') {
    console.log('Company data changed; re-fetch /employer/company');
  } else {
    // `test` (dashboard test webhook) and anything new
    console.log(`Unhandled event type: ${eventType}`);
  }

  // Respond quickly; do heavy work asynchronously
  return NextResponse.json({ received: true });
}
