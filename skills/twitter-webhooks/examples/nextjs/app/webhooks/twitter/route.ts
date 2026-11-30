// Generated with: twitter-webhooks skill
// https://github.com/hookdeck/webhook-skills

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

const OAUTH2_HEADER = 'x-twitter-webhooks-signature-oauth2';
const LEGACY_HEADER = 'x-twitter-webhooks-signature';

// Keys that sit beside the activity key in an Account Activity API (AAA) payload.
const AAA_NON_ACTIVITY_KEYS = new Set(['for_user_id', 'user_has_blocked', 'is_blocked_by', 'users', 'apps']);

interface TwitterSecrets {
  clientSecret?: string;
  consumerSecret?: string;
}

/**
 * `sha256=` + base64(HMAC-SHA256(secret, message)). The same primitive produces
 * the CRC `response_token` (message = crc_token) and both signature headers
 * (message = raw body).
 */
export function buildSignature(message: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(message).digest('base64');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Verify an X webhook POST. X-Twitter-Webhooks-Signature-OAuth2 is keyed with the
 * OAuth 2.0 client secret (recommended); X-Twitter-Webhooks-Signature with the
 * OAuth 1.0 consumer secret (legacy). An app may receive either or both, so
 * accept a match on any header you hold the secret for.
 */
export function verifyTwitterSignature(
  rawBody: string,
  headers: Headers,
  { clientSecret, consumerSecret }: TwitterSecrets
): boolean {
  const checks: [string | null, string | undefined][] = [
    [headers.get(OAUTH2_HEADER), clientSecret],
    [headers.get(LEGACY_HEADER), consumerSecret],
  ];
  return checks.some(
    ([signature, secret]) => !!signature && !!secret && safeEqual(signature, buildSignature(rawBody, secret))
  );
}

/**
 * The event type: `data.event_type` on X Activity API (XAA) payloads, or the
 * activity key (`tweet_create_events`, `user_event`, ...) on AAA payloads.
 */
export function eventTypeOf(payload: any): string | undefined {
  if (typeof payload?.data?.event_type === 'string') return payload.data.event_type;
  return Object.keys(payload ?? {}).find((key) => !AAA_NON_ACTIVITY_KEYS.has(key));
}

function secrets(): TwitterSecrets {
  return {
    clientSecret: process.env.TWITTER_CLIENT_SECRET,
    consumerSecret: process.env.TWITTER_CONSUMER_SECRET,
  };
}

// CRC (Challenge-Response Check): X sends GET ?crc_token=... when the webhook is
// created, on PUT /2/webhooks/:id and periodically. A wrong answer marks the
// webhook invalid and stops delivery.
export async function GET(request: NextRequest) {
  const crcToken = request.nextUrl.searchParams.get('crc_token');
  // Use the OAuth 2.0 client secret when the app has one, as X recommends.
  const { clientSecret, consumerSecret } = secrets();
  const secret = clientSecret || consumerSecret;

  if (!crcToken) {
    return NextResponse.json({ error: 'Missing crc_token' }, { status: 400 });
  }
  if (!secret) {
    return NextResponse.json({ error: 'Server misconfigured: set TWITTER_CLIENT_SECRET' }, { status: 500 });
  }

  return NextResponse.json({ response_token: buildSignature(crcToken, secret) });
}

// Event deliveries: verify against the raw body, before parsing.
export async function POST(request: NextRequest) {
  const rawBody = await request.text();

  if (!verifyTwitterSignature(rawBody, request.headers, secrets())) {
    console.error('X signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const eventType = eventTypeOf(payload);

  switch (eventType) {
    // X Activity API events
    case 'post.create':
    case 'post.mention.create':
    case 'post.reply.create':
      console.log(`${eventType} ${payload.data.event_uuid}: post ${payload.data.payload.id}`);
      // Your code: handle the Post in data.payload
      break;
    case 'like.create':
    case 'follow.follow':
    case 'follow.unfollow':
      console.log(`${eventType} for filter ${JSON.stringify(payload.data.filter)}`);
      // Your code: update likes or followers
      break;
    case 'dm.received':
    case 'dm.sent':
      console.log(`${eventType} ${payload.data.event_uuid}`);
      // Your code: handle the direct message in data.payload
      break;
    case 'oauth.revoke':
      console.log(`oauth.revoke for user ${payload.data.payload.user_id}`);
      // Your code: remove the revoked user's state
      break;

    // Account Activity API payloads (end of life February 28, 2027)
    case 'tweet_create_events':
    case 'favorite_events':
    case 'follow_events':
    case 'direct_message_events':
      console.log(`${eventType} for ${payload.for_user_id}: ${payload[eventType].length} item(s)`);
      // Your code: handle each object in the array; follow_events items carry type follow or unfollow
      break;
    case 'user_event':
      console.log('user_event: authorization revoked');
      // Your code: remove the revoked user's state
      break;

    default:
      console.log(`Unhandled X event: ${eventType}`);
  }

  // Acknowledge within 10 seconds. X can deliver an event more than once, so
  // process idempotently.
  return NextResponse.json({ received: true });
}
