// Generated with: kaufland-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyKauflandNotification, handleEvent, isObject } from '../../../lib/kaufland';

// Subscription check: Kaufland sends GET ?mode=subscribe&challenge=<random> when you subscribe
// or change a subscription, and expects a body containing only the challenge
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const challenge = params.get('challenge');
  if (params.get('mode') !== 'subscribe' || !challenge || params.getAll('challenge').length !== 1) {
    return new NextResponse('Bad request', { status: 400 });
  }
  return new NextResponse(challenge, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' },
  });
}

export async function POST(request: NextRequest) {
  const secretKey = process.env.KAUFLAND_SECRET_KEY;
  // The callback URL comes from configuration, NOT from request.url or Host / X-Forwarded-* headers:
  // proxies and tunnels rewrite those, and the signed URL is the one registered with Kaufland, byte for byte
  const callbackUrl = process.env.KAUFLAND_CALLBACK_URL;
  if (!secretKey || !callbackUrl) {
    console.error('KAUFLAND_SECRET_KEY and KAUFLAND_CALLBACK_URL must be set');
    return NextResponse.json({ error: 'Webhook verification not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyKauflandNotification({
    rawBody,
    signature: request.headers.get('shop-signature'),
    timestamp: request.headers.get('shop-timestamp'),
    callbackUrl,
    secretKey,
  });
  if (!result.valid) {
    console.error(`Kaufland notification verification failed: ${result.error}`);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!isObject(body)) {
    return NextResponse.json({ error: 'Body must be a JSON object' }, { status: 400 });
  }

  // id_message is the same on every retry of an event: use it as the idempotency key
  console.log(`Kaufland message ${typeof body.id_message === 'string' ? body.id_message : 'unknown'}`);
  handleEvent(body);

  // Kaufland needs 200/201/202/204 within 5 seconds: queue slow work
  return NextResponse.json({ received: true });
}
