// Generated with: rootly-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { isTimestampFresh, parseRootlySignature, verifyRootlySignature } from '../../../lib/rootly';

export async function POST(request: NextRequest) {
  // Exact bytes, not re-serialized JSON: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const header = request.headers.get('x-rootly-signature');

  // Verify the signature before trusting the payload
  if (!verifyRootlySignature(rawBody, header, process.env.ROOTLY_WEBHOOK_SECRET)) {
    console.error('Rootly webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const parsed = parseRootlySignature(header);
  if (!parsed || !isTimestampFresh(parsed.timestamp, Number(process.env.ROOTLY_WEBHOOK_TOLERANCE_SECONDS))) {
    console.error('Rootly webhook timestamp outside tolerance');
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification
  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (payload === null || typeof payload !== 'object' || !payload.event) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // Envelope: { event: { id, type, issued_at }, data: { ... } }
  // Use event.id to deduplicate retries (Rootly resends the same payload).
  const { id: event_id, type } = payload.event;
  const data = payload.data || {};
  console.log(`Received Rootly ${type} (event ${event_id})`);

  switch (type) {
    case 'incident.created':
      console.log(`Incident created: ${data.title} (${data.id}) status=${data.status}`);
      break;

    case 'incident.updated':
      console.log(`Incident updated: ${data.title} (${data.id}) status=${data.status}`);
      break;

    case 'incident.mitigated':
      console.log(`Incident mitigated: ${data.title} (${data.id})`);
      break;

    case 'incident.resolved':
      console.log(`Incident resolved: ${data.title} (${data.id})`);
      break;

    case 'alert.created':
      console.log(`Alert created: ${data.summary} (${data.id}) source=${data.source}`);
      break;

    default:
      // incident.cancelled, alert.updated, pulse.created, genius_workflow_run.*, ...
      console.log(`Unhandled Rootly event type: ${type}`);
  }

  return NextResponse.json({ received: true });
}
