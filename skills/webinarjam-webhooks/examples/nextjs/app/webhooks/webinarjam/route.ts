// Generated with: webinarjam-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyWebinarJamRequest } from '../../../lib/verify-webinarjam';

/**
 * WebinarJam documents neither the content type nor the field names, so parse what arrives:
 * form fields, JSON, or the raw text if it's neither. Log a real request and adjust.
 */
function parseBody(raw: string, contentType: string): unknown {
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(raw));
  }
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

/**
 * WebinarJam sends no documented field naming the trigger. Give each automation rule its own
 * URL with a `trigger` parameter you choose, such as
 * https://example.com/webhooks/webinarjam?trigger=registered. These values are yours, not
 * WebinarJam's.
 */
function handleTrigger(trigger: string | null, lead: unknown): void {
  switch (trigger) {
    case 'registered': // rule: If they register
      // Your code: add the lead to your CRM
      break;

    case 'attended-live': // rule: If they attend the live webinar
      // Your code: tag the lead as an attendee
      break;

    case 'attended-replay': // rule: If they attend the webinar replay
      // Your code: tag the lead as a replay viewer
      break;

    case 'purchased': // rule: If they purchase your product
      // Your code: mark the lead as a customer
      break;

    case 'missed': // rule: If they miss the webinar (sent after the session ends)
      // Your code: send the replay link
      break;

    case 'left-early': // rule: If they leave early (sent after the session ends)
      // Your code: follow up with the replay
      break;

    default:
      console.log(`Unrouted WebinarJam request (trigger=${trigger}):`, lead);
  }
}

export async function POST(request: NextRequest) {
  if (!process.env.WEBINARJAM_WEBHOOK_SECRET) {
    return NextResponse.json({ error: 'Webhook authentication not configured' }, { status: 500 });
  }

  // Authenticate before reading or parsing the body.
  if (!verifyWebinarJamRequest(request.headers)) {
    return NextResponse.json({ error: 'Invalid or missing webhook credential' }, { status: 401 });
  }

  // Read the raw text so any content type works.
  const lead = parseBody(await request.text(), request.headers.get('content-type') ?? '');

  try {
    handleTrigger(request.nextUrl.searchParams.get('trigger'), lead);
  } catch (err) {
    console.error('Error handling WebinarJam webhook:', err);
    return NextResponse.json({ error: 'Handler error' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
