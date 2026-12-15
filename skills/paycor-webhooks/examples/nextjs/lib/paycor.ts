// Generated with: paycor-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// paycor-signature is the standard (padded) base64 of a 32-byte digest: 43 characters plus "="
const SIGNATURE_FORMAT = /^[A-Za-z0-9+/]{43}=$/;
// The Date header is signed as-is (e.g. "Tue, 15 Dec 2026 10:00:00 GMT"): printable ASCII only
const DATE_FORMAT = /^[\x20-\x7e]{1,100}$/;

export interface VerifyInput {
  rawBody: Buffer;
  signature: string | null | undefined;
  date: string | null | undefined;
  notificationUrl: string;
  secret: string;
}

export interface VerifyResult {
  valid: boolean;
  error?: string;
}

/**
 * Verify a Paycor event notification.
 *
 * paycor-signature = base64(HMAC-SHA256(Event Secret, <Event Notification URL> + <raw body> + <Date header>)),
 * concatenated with no separators. The URL is the one set in AppCreator, exactly.
 */
export function verifyPaycorSignature(input: VerifyInput): VerifyResult {
  const { rawBody, signature, date, notificationUrl, secret } = input;
  // Validate the format first: Buffer.from(x, 'base64') silently drops bad characters
  if (typeof signature !== 'string' || !SIGNATURE_FORMAT.test(signature)) {
    return { valid: false, error: 'Missing or malformed paycor-signature' };
  }
  if (typeof date !== 'string' || !DATE_FORMAT.test(date)) {
    return { valid: false, error: 'Missing or malformed Date header' };
  }
  const expected = Buffer.from(
    crypto.createHmac('sha256', secret).update(notificationUrl).update(rawBody).update(date).digest('base64')
  );
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  return { valid: true };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown';

const EMPLOYEE_EVENTS = new Set([
  'Employee.Created',
  'Employee.Modified',
  'Employee.Deleted',
  'Employee.Activation',
  'Employee.Deactivation',
]);
const LEGAL_ENTITY_EVENTS = new Set([
  'LegalEntity.Activation',
  'LegalEntity.Deactivation',
  'LegalEntity.Onboarding',
  'LegalEntity.Offboarding',
]);

// Notifications say WHAT changed (EventType, ItemId, Resource.Url); fetch the data from the Paycor API.
// Every field is untrusted.
export function handleEvent(body: Record<string, unknown>): void {
  const eventType = typeof body.EventType === 'string' ? body.EventType : '';
  const resource = isObject(body.Resource) ? body.Resource : {};
  if (EMPLOYEE_EVENTS.has(eventType)) {
    console.log(`${eventType}: employee ${text(body.ItemId)} in legal entity ${text(body.LegalEntityId)}`);
  } else if (eventType === 'Payroll.Payrun.Distributed') {
    console.log(`${eventType}: fetch ${text(resource.Url)}`);
  } else if (LEGAL_ENTITY_EVENTS.has(eventType)) {
    console.log(`${eventType}: legal entity ${text(body.LegalEntityId)}`);
  } else {
    console.log(`Unhandled Paycor event: ${text(body.EventType)} (${text(resource.Url)})`);
  }
}
