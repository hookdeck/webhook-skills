// Generated with: multisafepay-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest } from 'next/server';
import {
  verifyMultiSafepaySignature,
  handleNotification,
  isObject,
  maxAgeFromEnv,
} from '../../../lib/multisafepay';

const plain = (body: string, status: number) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

// Only POST notifications are signed: set notification_method to POST (GET notifications are not)
export async function POST(request: NextRequest) {
  // The website API key (MultiSafepay's SDKs trim it, so stray whitespace doesn't break the HMAC)
  const apiKey = (process.env.MULTISAFEPAY_API_KEY ?? '').trim();
  if (!apiKey) {
    console.error('MULTISAFEPAY_API_KEY is not set');
    return plain('Webhook secret not configured', 500);
  }

  // Read the exact bytes BEFORE parsing: the signature covers "<timestamp>:<raw body>"
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyMultiSafepaySignature(rawBody, request.headers.get('auth'), apiKey, {
    maxAgeSeconds: maxAgeFromEnv(),
  });
  if (!result.valid) {
    console.error(`MultiSafepay notification verification failed: ${result.error}`);
    return plain('Invalid signature', 401);
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return plain('Invalid JSON', 400);
  }
  if (!isObject(body)) {
    return plain('Body must be a JSON object', 400);
  }

  // The URL also carries ?transactionid=<order_id>&timestamp=... (unsigned)
  handleNotification(body);

  // Acknowledge with a body of OK, or MultiSafepay resends (3 times, 15 minutes apart)
  return plain('OK', 200);
}
