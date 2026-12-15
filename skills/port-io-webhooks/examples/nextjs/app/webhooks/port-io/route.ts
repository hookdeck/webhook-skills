// Generated with: port-io-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyPortSignature, isTimestampFresh, getPortEventType } from '../../../lib/port-io';

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('x-port-signature');
  const timestamp = request.headers.get('x-port-timestamp');

  // Verify the signature before trusting the payload
  if (!verifyPortSignature(rawBody, signature, timestamp, process.env.PORT_IO_WEBHOOK_SECRET)) {
    console.error('Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (!isTimestampFresh(timestamp as string, Number(process.env.PORT_IO_WEBHOOK_TOLERANCE_SECONDS))) {
    console.error('Webhook timestamp outside tolerance');
    return NextResponse.json({ error: 'Timestamp outside tolerance' }, { status: 401 });
  }

  // Parse only after verification. The body is user-defined by the payload
  // mapping, so a non-JSON or non-object body is still a genuine Port request:
  // log it and acknowledge it rather than rejecting it.
  let body: any;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    console.log('Received Port webhook with a non-JSON body:', rawBody.toString('utf8'));
    return NextResponse.json({ received: true });
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    console.log('Received Port webhook with a non-object JSON body:', body);
    return NextResponse.json({ received: true });
  }

  const portContext = body.port_context || {};
  const runId = portContext.runId;
  const eventType = getPortEventType(body);
  const diff = (body.event && body.event.diff) || {};
  console.log(`Received Port ${eventType} (run ${runId})`);

  switch (eventType) {
    case 'SELF_SERVICE_ACTION': {
      // A user ran a self-service action. Inputs are spread at the root.
      // Async actions (the default): report the outcome with
      // PATCH https://api.port.io/v1/actions/runs/{runId}
      const { port_context: _ctx, ...inputs } = body;
      console.log(`Action ${portContext.action} run ${runId} inputs:`, inputs);
      break;
    }

    case 'ENTITY_CREATED':
      console.log(`Entity created: ${diff.after.blueprint}/${diff.after.identifier}`);
      break;

    case 'ENTITY_UPDATED':
      console.log(`Entity updated: ${diff.after.blueprint}/${diff.after.identifier}`);
      break;

    case 'RUN_CREATED':
      console.log(`Action run created: ${diff.after.id} (${diff.after.action && diff.after.action.identifier})`);
      break;

    default:
      // ENTITY_DELETED, RUN_UPDATED and anything else
      console.log(`Unhandled Port event type: ${eventType}`);
  }

  return NextResponse.json({ received: true });
}
