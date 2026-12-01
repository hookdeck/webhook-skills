// Generated with: vapi-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// message.type values whose JSON reply Vapi uses to steer the live call.
export const REQUEST_RESPONSE_TYPES = [
  'assistant-request',
  'tool-calls',
  'transfer-destination-request',
  'knowledge-base-request',
  'handoff-destination-request',
] as const;

// Informational message.type values: any 2xx acknowledges them.
export const INFORMATIONAL_TYPES = [
  'status-update',
  'end-of-call-report',
  'hang',
  'conversation-update',
  'transcript',
  'speech-update',
  'model-output',
  'transfer-update',
  'user-interrupted',
  'language-change-detected',
  'phone-call-control',
  'chat.created',
  'chat.deleted',
  'session.created',
  'session.updated',
  'session.deleted',
] as const;

export interface VapiSignatureOptions {
  /** The credential's Algorithm: sha256, sha512 or sha1. */
  algorithm?: string;
  /** The credential's Payload Format. Vapi's default is `{timestamp}.{body}`. */
  payloadFormat?: string;
  /** The credential's Signature Encoding: hex (default) or base64. */
  encoding?: crypto.BinaryToTextEncoding;
}

/**
 * Verify a Vapi HMAC credential's signature. With Vapi's defaults, `x-signature`
 * is a hex HMAC of `{x-timestamp}.{raw body}` keyed with the credential's secret.
 * A signature prefix such as `sha256=` isn't handled: strip it first if you set one.
 */
export function verifyVapiSignature(
  rawBody: string,
  headers: Headers,
  secret: string | undefined,
  { algorithm = 'sha256', payloadFormat = '{timestamp}.{body}', encoding = 'hex' }: VapiSignatureOptions = {}
): boolean {
  const signature = headers.get('x-signature');
  const timestamp = headers.get('x-timestamp');
  if (!secret || !signature) return false;
  if (payloadFormat.includes('{timestamp}') && !timestamp) return false;

  // Fill the template with the x-timestamp header (not message.timestamp) and the raw body.
  const signed = payloadFormat
    .replace('{timestamp}', () => timestamp ?? '')
    .replace('{body}', () => rawBody);
  const expected = crypto.createHmac(algorithm, secret).update(signed).digest(encoding);

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  // Read the raw body: the signature covers the exact bytes Vapi sent.
  const rawBody = await request.text();
  const valid = verifyVapiSignature(rawBody, request.headers, process.env.VAPI_WEBHOOK_SECRET, {
    algorithm: process.env.VAPI_HMAC_ALGORITHM || 'sha256',
    payloadFormat: process.env.VAPI_PAYLOAD_FORMAT || '{timestamp}.{body}',
    encoding: (process.env.VAPI_SIGNATURE_ENCODING as crypto.BinaryToTextEncoding) || 'hex',
  });
  if (!valid) {
    console.error('Vapi webhook signature verification failed');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // The event type is NESTED at message.type, not a top-level field.
  const message = JSON.parse(rawBody)?.message ?? {};
  // A final-transcript subscription can send this variant of `transcript`.
  const type: string | undefined =
    message.type === 'transcript[transcriptType="final"]' ? 'transcript' : message.type;
  const callId = message.call?.id;
  console.log(`Received Vapi message ${type} (call ${callId})`);

  // --- Request/response types: Vapi reads the JSON you return ---

  if (type === 'assistant-request') {
    // Vapi allows 7.5 seconds end to end and never retries it.
    // Return { assistantId } | { assistant } | { squadId } | { squad } | { destination } | { error }.
    return NextResponse.json({
      assistantId: process.env.VAPI_ASSISTANT_ID || 'YOUR_ASSISTANT_ID',
    });
  }

  if (type === 'tool-calls') {
    // Return one result per entry in toolCallList.
    const toolCallList: { id: string; function?: { name?: string } }[] = message.toolCallList ?? [];
    const results = toolCallList.map((tc) => ({
      name: tc.function?.name,
      toolCallId: tc.id,
      // Your code: run the tool and return its output as the result.
      result: JSON.stringify({ status: 'ok' }),
    }));
    return NextResponse.json({ results });
  }

  if (type === 'transfer-destination-request') {
    // Supply the destination for a transferCall that had none, or { error } to refuse.
    return NextResponse.json({
      destination: { type: 'number', number: process.env.VAPI_TRANSFER_NUMBER || '+15551234567' },
      message: { type: 'request-start', message: 'Transferring you now.' },
    });
  }

  if (type === 'knowledge-base-request') {
    // Your code: look up documents for message.messages and return them.
    return NextResponse.json({ documents: [] });
  }

  if (type === 'handoff-destination-request') {
    // Name the assistant to hand the call to (assistantId or assistantName).
    return NextResponse.json({
      destination: {
        type: 'assistant',
        assistantId: process.env.VAPI_HANDOFF_ASSISTANT_ID || 'YOUR_ASSISTANT_ID',
      },
    });
  }

  // --- Informational types: acknowledge with 200, no body needed ---

  switch (type) {
    case 'status-update':
      console.log('Call status:', message.status);
      break;
    case 'end-of-call-report':
      // Sent once per call by default and not retried, so store it now.
      // Retries (with a backoffPlan) repeat it: skip a call.id you already saved.
      console.log('End of call:', message.endedReason, 'cost:', message.cost);
      // Your code: save the report, keyed on message.call.id.
      break;
    case 'transcript':
      console.log('Transcript:', message.role, message.transcript);
      break;
    default:
      if (!INFORMATIONAL_TYPES.includes(type as (typeof INFORMATIONAL_TYPES)[number])) {
        console.log(`Unhandled Vapi message type: ${type}`);
      }
  }

  return NextResponse.json({ received: true });
}
