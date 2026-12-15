// Generated with: frame-io-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// X-Frameio-Signature is "v0=" followed by a 64-character hex HMAC-SHA256 digest
const SIG_RE = /^v0=[0-9a-fA-F]{64}$/;

/**
 * Verify a Frame.io webhook signature.
 *
 * X-Frameio-Signature = "v0=" + hex(HMAC-SHA256(secret, "v0:" + timestamp + ":" + raw body))
 */
export function verifyFrameioSignature(
  rawBody: Buffer,
  signature: string | null,
  timestamp: string | null,
  secret: string | undefined
): boolean {
  // Validate the format before decoding anything
  if (!signature || !timestamp || !secret || !SIG_RE.test(signature)) {
    return false;
  }

  // Build the signed message as bytes: the header value exactly as received,
  // then the raw body untouched
  const message = Buffer.concat([
    Buffer.from('v0:', 'utf8'),
    Buffer.from(timestamp, 'latin1'),
    Buffer.from(':', 'utf8'),
    rawBody,
  ]);
  const expected = crypto.createHmac('sha256', secret).update(message).digest();
  const received = Buffer.from(signature.slice(3), 'hex');

  try {
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  } catch {
    return false;
  }
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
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
  const signature = request.headers.get('x-frameio-signature');
  const timestamp = request.headers.get('x-frameio-request-timestamp');

  // Verify the signature before trusting the payload
  if (!verifyFrameioSignature(rawBody, signature, timestamp, process.env.FRAME_IO_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(timestamp as string, Number(process.env.FRAME_IO_WEBHOOK_TOLERANCE_SECONDS))) {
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

  const { type, resource, workspace, project } = event;
  console.log(
    `Received ${type} for ${resource?.type} ${resource?.id} ` +
      `(workspace ${workspace?.id}, project ${project?.id})`
  );

  // Payloads carry only IDs: fetch details from the Frame.io V4 API if you need them
  switch (type) {
    case 'file.created':
      // Fires before the upload finishes; wait for file.upload.completed or file.ready
      console.log(`File ${resource?.id} created`);
      break;

    case 'file.upload.completed':
      console.log(`File ${resource?.id} finished uploading`);
      break;

    case 'file.ready':
      // All transcodes are done: safe to fetch media links
      console.log(`File ${resource?.id} is ready`);
      break;

    case 'comment.created':
      console.log(`Comment ${resource?.id} created`);
      break;

    default:
      // file.updated, folder.*, project.*, share.*, metadata.value.updated and anything new
      console.log(`Unhandled event type: ${type}`);
  }

  return NextResponse.json({ received: true });
}
