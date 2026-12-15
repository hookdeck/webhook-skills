// Generated with: finix-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyFinixSignature, toleranceFromEnv, handleEvent, isObject, str } from '../../../lib/finix';

export async function POST(request: NextRequest) {
  const signingKey = process.env.FINIX_WEBHOOK_SECRET;
  if (!signingKey) {
    console.error('FINIX_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook signing key not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers "<timestamp>:<raw body>"
  const rawBody = Buffer.from(await request.arrayBuffer());
  const header = request.headers.get('finix-signature');

  // When a webhook is created through the API, Finix sends an empty test event and only enables
  // the webhook if it gets a 2xx. Acknowledge an empty, unsigned body without processing anything.
  if (rawBody.length === 0 && header === null) {
    console.log('Finix webhook validation request acknowledged');
    return NextResponse.json({ received: true });
  }

  const result = verifyFinixSignature(rawBody, header, signingKey, { toleranceSeconds: toleranceFromEnv() });
  if (!result.valid) {
    console.error(`Finix webhook signature verification failed: ${result.error}`);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }
  if (rawBody.length === 0) return NextResponse.json({ received: true });

  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!isObject(body) || typeof body.entity !== 'string' || typeof body.type !== 'string') {
    return NextResponse.json({ error: 'Expected an event with entity and type' }, { status: 400 });
  }

  // Every event has a unique id (event_...): use it to skip duplicates
  console.log(`Finix event ${str(body.id) || '(no id)'}`);
  handleEvent({ ...body, entity: body.entity, type: body.type });

  // Any 2xx stops retries; do slow work asynchronously
  return NextResponse.json({ received: true });
}
