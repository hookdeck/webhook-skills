// Generated with: talkable-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// Standard base64 of the 64-character hex digest: 86 characters plus "=="
const SIGNATURE_FORMAT = /^[A-Za-z0-9+/]{86}==$/;
// Talkable recommends rejecting timestamps more than 300 seconds from now
const TOLERANCE_SECONDS = 300;

export interface VerifyResult {
  valid: boolean;
  error?: string;
}

export interface VerifyOptions {
  requireTimestamp?: boolean;
  now?: number;
}

/**
 * Verify a Talkable Custom App webhook signature.
 *
 * x-talkable-signature is base64 of the lowercase HEX TEXT of HMAC-SHA256(webhook key, message).
 * The message is the raw body, or "<x-talkable-timestamp>.<raw body>" when the
 * "Add timestamp to signature" option is on.
 */
export function verifyTalkableSignature(
  rawBody: Buffer,
  signatureHeader: string | null | undefined,
  timestampHeader: string | null | undefined,
  key: string,
  options: VerifyOptions = {}
): VerifyResult {
  const requireTimestamp = options.requireTimestamp ?? false;
  const now = options.now ?? Date.now() / 1000;
  if (typeof signatureHeader !== 'string' || !SIGNATURE_FORMAT.test(signatureHeader)) {
    return { valid: false, error: 'Missing or malformed x-talkable-signature' };
  }
  let message = rawBody;
  // Like Talkable's examples, any x-talkable-timestamp header is treated as signed
  if (timestampHeader !== undefined && timestampHeader !== null) {
    if (!/^\d+$/.test(timestampHeader)) {
      return { valid: false, error: 'Malformed x-talkable-timestamp' };
    }
    if (Math.abs(now - Number(timestampHeader)) > TOLERANCE_SECONDS) {
      return { valid: false, error: 'Timestamp outside the tolerance window' };
    }
    message = Buffer.concat([Buffer.from(`${timestampHeader}.`), rawBody]);
  } else if (requireTimestamp) {
    return { valid: false, error: 'Missing x-talkable-timestamp' };
  }
  const hex = crypto.createHmac('sha256', key).update(message).digest('hex');
  const expected = Buffer.from(Buffer.from(hex, 'utf8').toString('base64'));
  const received = Buffer.from(signatureHeader);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  return { valid: true };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown';
}

/**
 * Custom App bodies carry no event name by default. Read a fixed-text `action` attribute you add
 * to each action's payload, or fall back to the action's documented default fields.
 */
export function detectAction(body: Record<string, unknown>): string {
  if (typeof body.action === 'string' && body.action) return body.action;
  if ('referral_status' in body) return 'referral';
  if ('refund_subtotal' in body || 'refunded_at' in body) return 'refund';
  if ('reason' in body) return 'send_reward';
  if ('share_type' in body) return 'offer_share';
  if ('event_number' in body || 'event_category' in body) return 'event';
  return 'unknown';
}

const EMAIL_ACTIONS = new Set([
  'refund',
  'offer_share',
  'sync_signups',
  'sync_email_optins',
  'sync_phone_optins',
  'unsubscribe',
]);

// Every field is untrusted: read through type checks, never assume a shape
export function handleEvent(body: Record<string, unknown>): void {
  const action = detectAction(body);
  if (action === 'referral' || action === 'referral_create' || action === 'referral_status_change') {
    console.log(
      `${action}: ${text(body.referral_status)} (advocate ${text(body.advocate_email)}, friend ${text(body.friend_email)})`
    );
  } else if (action === 'send_reward') {
    console.log(`${action}: ${text(body.reason)} reward ${text(body.amount)} coupon ${text(body.coupon_code)}`);
  } else if (action === 'event') {
    console.log(`${action}: ${text(body.type)} ${text(body.event_number)} ${text(body.subtotal)} ${text(body.currency_iso_code)}`);
  } else if (EMAIL_ACTIONS.has(action)) {
    console.log(`${action}: ${text(body.email)}`);
  } else {
    console.log(`Unhandled Talkable action: ${action}`);
  }
}
