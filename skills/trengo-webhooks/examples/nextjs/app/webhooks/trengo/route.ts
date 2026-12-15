// Generated with: trengo-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyTrengoSignature, parseBody, resolveType, handleEvent } from '../../../lib/trengo';

export async function POST(request: NextRequest) {
  const signingSecret = process.env.TRENGO_SIGNING_SECRET;
  if (!signingSecret) {
    console.error('TRENGO_SIGNING_SECRET is not set');
    return NextResponse.json({ error: 'Signing secret not configured' }, { status: 500 });
  }

  // Read the exact bytes BEFORE parsing: the signature covers "<timestamp>.<raw body>"
  const rawBody = Buffer.from(await request.arrayBuffer());

  const result = verifyTrengoSignature(rawBody, request.headers.get('trengo-signature'), signingSecret);
  if (!result.valid) {
    console.error(`Trengo webhook signature verification failed: ${result.error}`);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // Parse only after verification, according to the content type
  const fields = parseBody(rawBody, request.headers.get('content-type'));
  if (!fields) {
    return NextResponse.json({ error: 'Expected a form-encoded or JSON object body' }, { status: 400 });
  }

  handleEvent(resolveType(fields, request.nextUrl.searchParams.get('type')), fields);

  return NextResponse.json({ received: true });
}
