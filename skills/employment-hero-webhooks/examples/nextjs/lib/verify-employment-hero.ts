// Generated with: employment-hero-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// Employment Hero signs each webhook with two headers:
//   X-EmploymentHero-Timestamp: <timestamp>
//   X-EmploymentHero-Signature: <base64 HMAC-SHA256 of "<timestamp>.<raw body>">
// The secret key from the Developer Portal is base64: decode it to get the HMAC key.

/**
 * The secret is issued base64-encoded: the HMAC key is its decoded bytes.
 * Node's base64 decoder skips characters it doesn't know and ignores stray
 * bits, so insist on canonical base64 instead of keying with the wrong bytes.
 * Surrounding whitespace (a pasted trailing newline) is trimmed.
 */
export function decodeBase64Secret(secret: string | undefined | null): Buffer | null {
  const value = String(secret ?? '').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const key = Buffer.from(value, 'base64');
  if (key.length === 0) return null;
  if (key.toString('base64').replace(/=+$/, '') !== value.replace(/=+$/, '')) return null;
  return key;
}

/** Constant-time comparison of two byte buffers that may differ in length. */
function bytesEqual(given: Buffer, expected: Buffer): boolean {
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

export function verifyEmploymentHeroWebhook(
  rawBody: Buffer | string,
  signature: string | null | undefined,
  timestamp: string | null | undefined,
  secret: string | undefined
): boolean {
  const key = decodeBase64Secret(secret);
  if (!key || !signature || !timestamp) return false;
  const expected = crypto
    .createHmac('sha256', key)
    .update(`${timestamp}.`, 'utf8')
    .update(rawBody)
    .digest('base64');
  // Employment Hero's sample compares the base64 strings (secure_compare).
  return bytesEqual(Buffer.from(signature.trim(), 'utf8'), Buffer.from(expected, 'utf8'));
}

/**
 * Employment Hero names the event in the top-level `event` field (snake_case, such as
 * `leave_request_approved`) and puts the resource in `data`. The payload has no event or
 * delivery ID, and `data.id` repeats across one resource's events, so a hash of the raw
 * body makes the dedupe key (Employment Hero retries up to 3 times).
 */
export function handleEvent(payload: unknown, rawBody: Buffer): { received: true } {
  const body = payload && typeof payload === 'object' ? (payload as { event?: unknown; data?: { id?: string } }) : {};
  const event = typeof body.event === 'string' ? body.event : undefined;
  const id = body.data?.id;
  const dedupeKey = crypto.createHash('sha256').update(rawBody).digest('hex');

  switch (event) {
    case 'employee_created':
    case 'employee_onboarded':
    case 'employee_updated':
      console.log(`Employee ${id}: ${event} (${dedupeKey.slice(0, 16)})`);
      // Your code: sync the employee record.
      break;
    case 'employee_offboarding':
      console.log(`Employee ${id} is offboarding`);
      // Your code: start deprovisioning.
      break;
    case 'leave_request_approved':
    case 'leave_request_declined':
      console.log(`Leave request ${id}: ${event}`);
      // Your code: update calendars or rosters.
      break;
    case 'timesheet_entry_created':
    case 'timesheet_entry_updated':
      console.log(`Timesheet entry ${id}: ${event}`);
      // Your code: sync hours.
      break;
    default:
      console.log(`Unhandled Employment Hero event: ${event}`);
  }
  return { received: true };
}
