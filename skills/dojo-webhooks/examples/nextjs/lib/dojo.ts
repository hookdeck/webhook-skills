// Generated with: dojo-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// "sha256=" then the 32 digest bytes as uppercase hex pairs joined by "-" (e.g. sha256=4B-49-F8-...)
const SIGNATURE_FORMAT = /^sha256=[0-9A-F]{2}(?:-[0-9A-F]{2}){31}$/;

/**
 * Verify a Dojo webhook signature.
 *
 * Dojo sends `dojo-signature: sha256=XX-XX-...`, the HMAC-SHA256 of the raw request body bytes keyed
 * with the webhook secret's value (UTF-8), written as uppercase hex byte pairs joined by dashes.
 */
export function verifyDojoSignature(
  rawBody: Buffer,
  signatureHeader: string | null | undefined,
  secret: string
): boolean {
  // Validate the exact format before comparing
  if (typeof signatureHeader !== 'string' || !SIGNATURE_FORMAT.test(signatureHeader)) return false;
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('hex').toUpperCase();
  const pairs = digest.match(/../g) || [];
  const expected = Buffer.from(`sha256=${pairs.join('-')}`);
  const received = Buffer.from(signatureHeader);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value : 'unknown';
}

const TERMINAL_EVENTS = new Set([
  'terminal_session.created',
  'terminal_session.status_updated',
  'terminal_session.signature_verification_required',
  'terminal_session.notification',
]);

// Every field is untrusted: read through type checks, never assume a shape
export function handleEvent(event: Record<string, unknown>): void {
  const type = text(event.event);
  const data = isObject(event.data) ? event.data : {};
  if (type === 'payment_intent.created' || type === 'payment_intent.status_updated') {
    console.log(`${type}: payment intent ${text(data.paymentIntentId)} is ${text(data.paymentStatus)}`);
  } else if (type === 'payment_intent.send-receipt') {
    // Note the hyphen
    console.log(`${type}: send a receipt for ${text(data.paymentIntentId)}`);
  } else if (TERMINAL_EVENTS.has(type)) {
    // Delivered in order per terminalSessionId
    console.log(`${type}: terminal session ${text(data.terminalSessionId)} state ${text(data.state)}`);
  } else {
    console.log(`Unhandled Dojo event: ${type}`);
  }
}
