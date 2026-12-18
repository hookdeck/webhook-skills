import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// Ampost signs `<Ampost-Timestamp>.<raw body>` with HMAC-SHA256 (hex) and sends it as
// `sha256=<hex>`. The key is the whole webhook secret (including whsec_) used as-is.
// This is NOT Standard Webhooks: nothing is base64-decoded.
function verifyAmpostSignature(
  rawBody: Buffer,
  signature: string | null,
  timestamp: string | null,
  secret: string | undefined
): boolean {
  if (!signature || !timestamp || !secret) return false;

  const hex = signature.startsWith('sha256=') ? signature.slice(7) : signature;
  // Validate length and alphabet before decoding: Buffer.from(x, 'hex') drops bad characters
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return false;

  // Signed message as bytes: timestamp header (latin1), ".", raw body bytes
  const signed = Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]);
  const expected = crypto.createHmac('sha256', secret).update(signed).digest();
  const received = Buffer.from(hex.toLowerCase(), 'hex');

  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

// Opt-in replay window. Off by default: Hookdeck retries and replays keep the original timestamp.
function timestampWithinTolerance(timestamp: string, toleranceSeconds: number): boolean {
  if (!toleranceSeconds) return true;
  if (!/^\d+$/.test(timestamp)) return false;
  return Math.abs(Date.now() / 1000 - Number(timestamp)) <= toleranceSeconds;
}

// Envelope: { id, type, createdAt, data }
interface AmpostEvent {
  id?: string;
  type?: string;
  createdAt?: string;
  data?: {
    post?: { id?: string; status?: string };
    platformPost?: { platform?: string; publishedUrl?: string | null; error?: { code?: string } | null };
    account?: { platform?: string; username?: string };
  };
}

export async function POST(request: NextRequest) {
  // Raw bytes: the exact bytes are what was signed
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('ampost-signature');
  const timestamp = request.headers.get('ampost-timestamp');

  if (!verifyAmpostSignature(rawBody, signature, timestamp, process.env.AMPOST_WEBHOOK_SECRET)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const tolerance = Number(process.env.AMPOST_WEBHOOK_TOLERANCE_SECONDS) || 0;
  if (!timestampWithinTolerance(timestamp as string, tolerance)) {
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification
  let payload: AmpostEvent;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (payload === null || typeof payload !== 'object') {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // Ampost-Event-Id equals payload.id and stays the same on retries and redeliveries:
  // store it and skip ids you have already handled.
  const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
  const post = data.post ?? {};
  const platformPost = data.platformPost ?? {};
  const account = data.account ?? {};

  switch (payload.type) {
    case 'post.published':
    case 'post.partial':
    case 'post.failed':
      console.log(`Post ${post.id} finished: ${payload.type} (${post.status})`);
      break;
    case 'post.platform.published':
      console.log(`Post ${post.id} live on ${platformPost.platform}: ${platformPost.publishedUrl}`);
      break;
    case 'post.platform.failed':
      console.log(`Post ${post.id} failed on ${platformPost.platform}: ${platformPost.error?.code}`);
      break;
    case 'account.needs_reconnect':
    case 'account.disconnected':
      console.log(`Account ${account.platform} ${account.username}: ${payload.type}`);
      break;
    case 'webhook.test':
      console.log('Ampost test event received');
      break;
    default:
      console.log(`Unhandled event: ${payload.type}`);
  }

  return NextResponse.json({ received: true });
}
