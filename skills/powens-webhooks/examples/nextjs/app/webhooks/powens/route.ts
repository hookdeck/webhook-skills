// Generated with: powens-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyPowensSignature, signedPathFromUrl, handleEvent, isObject } from '../../../lib/powens';

export async function POST(request: NextRequest) {
  const secret = process.env.POWENS_WEBHOOK_SECRET;
  // The signed path comes from the registered URL in configuration, NOT from request.url:
  // proxies, tunnels and Hookdeck change the path your server sees
  const path = signedPathFromUrl(process.env.POWENS_WEBHOOK_URL);
  if (!secret || !path) {
    console.error('POWENS_WEBHOOK_SECRET and a valid POWENS_WEBHOOK_URL must be set');
    return NextResponse.json({ error: 'Webhook verification not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyPowensSignature({
    rawBody,
    signature: request.headers.get('bi-signature'),
    date: request.headers.get('bi-signature-date'),
    path,
    secret,
  });
  if (!result.valid) {
    console.error(`Powens webhook verification failed: ${result.error}`);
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

  // id_webhook_data identifies this webhook payload uniquely: use it as the idempotency key
  console.log(`Powens webhook data ${typeof body.id_webhook_data === 'number' ? body.id_webhook_data : 'unknown'}`);
  handleEvent(body);

  // Any 2XX acknowledges the data; otherwise Powens keeps retrying
  return NextResponse.json({ received: true });
}
