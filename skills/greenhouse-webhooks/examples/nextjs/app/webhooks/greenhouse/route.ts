// Generated with: greenhouse-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// The Signature header is "sha256 " followed by the 64-character hex digest.
// Match the exact header value: no trimming, no other prefixes.
const SIG_RE = /^sha256 ([0-9a-fA-F]{64})$/;

/**
 * Verify a Greenhouse web hook signature.
 *
 * Signature: sha256 <hex(HMAC-SHA256(secret_key, raw body))>
 */
function verifyGreenhouseSignature(
  rawBody: Buffer,
  signatureHeader: string | null,
  secret: string | undefined
): boolean {
  if (!signatureHeader || !secret) {
    return false;
  }
  const match = SIG_RE.exec(signatureHeader);
  if (!match) {
    return false;
  }

  // Format is validated above, so hex decoding can't silently drop characters
  const received = Buffer.from(match[1], 'hex');
  const expected = crypto
    .createHmac('sha256', Buffer.from(secret, 'utf8'))
    .update(rawBody)
    .digest();

  try {
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  // Exact bytes, not text: Greenhouse signs the body exactly as sent
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('signature');
  const eventId = request.headers.get('greenhouse-event-id');

  // Verify the signature before trusting the payload
  if (!verifyGreenhouseSignature(rawBody, signature, process.env.GREENHOUSE_WEBHOOK_SECRET)) {
    console.error('Greenhouse webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // Parse only after verification
  let event: any;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const action: unknown = event.action;
  const application = event.payload?.application ?? {};
  const candidate = application.candidate ?? {};
  const candidateName = [candidate.first_name, candidate.last_name].filter(Boolean).join(' ');

  // Greenhouse-Event-ID is unique per delivery: use it to deduplicate retries
  console.log(`Received Greenhouse ${action} (event ${eventId})`);

  switch (action) {
    case 'new_candidate_application': {
      const jobs = (application.jobs ?? []).map((job: { name?: string }) => job.name).join(', ');
      console.log(`New application ${application.id} from ${candidateName} for ${jobs}`);
      break;
    }

    case 'candidate_stage_change':
      console.log(
        `Application ${application.id} (${candidateName}) moved to ${application.current_stage?.name}`
      );
      break;

    case 'hire_candidate':
      console.log(
        `${candidateName} hired on application ${application.id}, starts ${application.offer?.starts_at}`
      );
      break;

    default:
      // The ping sent when a web hook is saved, and every other action
      console.log(`Unhandled Greenhouse action: ${action}`);
  }

  // Greenhouse treats anything other than HTTP 200 as a failure
  return NextResponse.json({ received: true }, { status: 200 });
}
