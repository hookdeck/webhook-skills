// Generated with: teamtailor-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyTeamtailorSignature, handleEvent, isObject } from '../../../lib/teamtailor';

export async function POST(request: NextRequest) {
  const signatureKey = process.env.TEAMTAILOR_WEBHOOK_SECRET;
  if (!signatureKey) {
    console.error('TEAMTAILOR_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the v2 signature covers "<t>.<raw body>"
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyTeamtailorSignature(rawBody, request.headers.get('tt-signature'), signatureKey);
  if (!result.valid) {
    // v1 signatures land here too: set the webhook's signature version to v2
    console.error(`Teamtailor webhook signature verification failed: ${result.error}`);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!isObject(body) || !isObject(body.payload)) {
    return NextResponse.json({ error: 'Body must be a JSON object with a payload object' }, { status: 400 });
  }

  handleEvent(body.payload);

  // Teamtailor doesn't retry failed deliveries: answer fast, do slow work async
  return NextResponse.json({ received: true });
}
