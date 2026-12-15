// Generated with: chatwork-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// X-ChatWorkWebhookSignature is the 44-character padded base64 of a 32-byte digest
const SIG_RE = /^[A-Za-z0-9+/]{43}=$/;
// The webhook token is standard base64
const TOKEN_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Decode the webhook token into the HMAC key.
 * Chatwork signs with the token's base64-DECODED bytes, not the token string.
 * Returns null if the token is missing or not valid base64.
 */
export function decodeChatworkToken(token: string | undefined | null): Buffer | null {
  if (!token) return null;
  // Trim a pasted trailing newline from the env value (never trim the header)
  const t = token.trim();
  // Node's base64 decoder silently skips invalid characters, so validate first
  if (!TOKEN_RE.test(t) || t.length % 4 !== 0) return null;
  const key = Buffer.from(t, 'base64');
  return key.length > 0 ? key : null;
}

/**
 * Verify a Chatwork webhook signature:
 * base64(HMAC-SHA256(key = base64_decode(token), msg = raw body)).
 */
export function verifyChatworkSignature(
  rawBody: Buffer,
  signature: string | null | undefined,
  token: string | undefined | null
): boolean {
  if (!signature || !SIG_RE.test(signature)) {
    return false;
  }
  const key = decodeChatworkToken(token);
  if (!key) {
    return false;
  }

  const expected = crypto.createHmac('sha256', key).update(rawBody).digest('base64');

  // Both are 44 ASCII characters here, so the lengths always match
  return crypto.timingSafeEqual(
    Buffer.from(signature, 'latin1'),
    Buffer.from(expected, 'latin1')
  );
}

export async function POST(request: NextRequest) {
  const token = process.env.CHATWORK_WEBHOOK_SECRET;
  if (!decodeChatworkToken(token)) {
    console.error('CHATWORK_WEBHOOK_SECRET is missing or is not valid base64');
    return NextResponse.json({ error: 'Webhook token not configured' }, { status: 500 });
  }

  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());

  // Prefer the header; Chatwork also sends the same value as a query parameter
  const signature =
    request.headers.get('x-chatworkwebhooksignature') ||
    request.nextUrl.searchParams.get('chatwork_webhook_signature');

  // Verify the signature before trusting the payload
  if (!verifyChatworkSignature(rawBody, signature, token)) {
    console.error('Chatwork webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // Parse only after verification
  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (payload === null || typeof payload !== 'object') {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const { webhook_setting_id, webhook_event_type, webhook_event_time } = payload;
  const event = payload.webhook_event || {};
  console.log(`Received ${webhook_event_type} (setting ${webhook_setting_id}, time ${webhook_event_time})`);

  // Chatwork never retries and expects a 200 within 10 seconds:
  // queue slow work instead of doing it here.
  switch (webhook_event_type) {
    case 'message_created':
      // Skip your bot's own messages (account_id) to avoid reply loops
      console.log(`Message ${event.message_id} posted in room ${event.room_id} by ${event.account_id}`);
      break;

    case 'message_updated':
      console.log(`Message ${event.message_id} edited in room ${event.room_id} (update_time ${event.update_time})`);
      break;

    case 'mention_to_me':
      console.log(`Account ${event.from_account_id} mentioned ${event.to_account_id} in room ${event.room_id}`);
      break;

    default:
      console.log(`Unhandled event type: ${webhook_event_type}`);
  }

  // Keep the response small (Chatwork's limit is 2,048 bytes)
  return NextResponse.json({ received: true });
}
