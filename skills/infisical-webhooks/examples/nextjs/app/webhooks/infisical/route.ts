// Generated with: infisical-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyInfisicalSignature, handleEvent, isObject } from '../../../lib/infisical';

export async function POST(request: NextRequest) {
  const secret = process.env.INFISICAL_WEBHOOK_SECRET;
  if (!secret) {
    console.error('INFISICAL_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers the raw body only
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyInfisicalSignature(rawBody, request.headers.get('x-infisical-signature'), secret);
  if (!result.valid) {
    // Also what you get when the webhook has no secret key: Infisical then sends no header
    console.error(`Infisical webhook signature verification failed: ${result.error}`);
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

  handleEvent(body);

  // Infisical waits up to 30 seconds and doesn't retry: answer fast, do slow work async
  return NextResponse.json({ received: true });
}
