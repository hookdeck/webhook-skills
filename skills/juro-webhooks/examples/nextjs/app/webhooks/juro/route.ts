// Generated with: juro-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// `signature: sha256 <hex>`: the prefix, one space, then 64 lowercase hex characters
const SIG_RE = /^sha256 ([0-9a-f]{64})$/;

/**
 * Verify a Juro webhook signature.
 *
 * signature = "sha256 " + hex(HMAC-SHA256(secret_key, raw body))
 */
export function verifyJuroSignature(
  rawBody: Buffer,
  signatureHeader: string | null,
  secret: string | undefined
): boolean {
  const match = signatureHeader ? SIG_RE.exec(signatureHeader) : null;
  if (!match || !secret) {
    return false;
  }

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  // Both are 64 ASCII characters here, so the lengths always match
  return crypto.timingSafeEqual(
    Buffer.from(match[1], 'latin1'),
    Buffer.from(expected, 'latin1')
  );
}

export async function POST(request: NextRequest) {
  // Exact bytes, not text: the signature covers the raw body
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('signature');

  // Verify the signature before trusting the payload
  if (!verifyJuroSignature(rawBody, signature, process.env.JURO_WEBHOOK_SECRET)) {
    console.error('Juro webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // Parse only after verification
  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (payload === null || typeof payload !== 'object') {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  // `event` is an object; its `type` is the event name. `contract` is the contract object.
  const type = payload.event?.type;
  const contract = payload.contract ?? {};
  console.log(`Received Juro ${type} for contract ${contract.id} (${contract.name})`);

  switch (type) {
    case 'contract.created':
      // A contract instance has been generated: create the matching record
      console.log(`Contract created from template ${contract.template?.name}`);
      break;

    case 'contract.signed':
      // A contract instance was signed: check contract.status to see if it is fully signed
      console.log(`Contract signed, status ${contract.status}`);
      break;

    case 'contract.approval_requested':
      // An approval request was sent out by email
      console.log(`Approval requested for contract ${contract.id}`);
      break;

    case 'contract.approval_process_finished':
      // Everyone has approved the contract
      console.log(`Contract ${contract.id} fully approved`);
      break;

    default:
      // contract.commented, contract.deleted, contract.pdf_generated, ... and anything new
      console.log(`Unhandled Juro event type: ${type}`);
  }

  return NextResponse.json({ received: true });
}
