// Generated with: kaufland-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// Shop-Signature is a hex SHA-256 HMAC: 64 lowercase hex characters
const SIGNATURE_FORMAT = /^[0-9a-f]{64}$/;
// Shop-Timestamp is a Unix timestamp in seconds: digits only, checked before it is used
const TIMESTAMP_FORMAT = /^\d{1,12}$/;

/**
 * Kaufland's request-signing function (the same one used to sign Seller API calls):
 * hex HMAC-SHA256(secret key, method + "\n" + URI + "\n" + body + "\n" + timestamp)
 */
export function signKauflandRequest(
  method: string,
  uri: string,
  body: Buffer | string,
  timestamp: string | number,
  secretKey: string
): string {
  return crypto
    .createHmac('sha256', secretKey)
    .update(`${method}\n${uri}\n`)
    .update(body)
    .update(`\n${timestamp}`)
    .digest('hex');
}

export interface VerifyInput {
  rawBody: Buffer;
  signature: string | null | undefined;
  timestamp: string | null | undefined;
  callbackUrl: string;
  secretKey: string;
}

export interface VerifyResult {
  valid: boolean;
  error?: string;
}

/**
 * Verify a Kaufland push notification. Kaufland signs it like an API request:
 * method POST, the callback URL exactly as registered, the raw body and the Shop-Timestamp header.
 */
export function verifyKauflandNotification(input: VerifyInput): VerifyResult {
  const { rawBody, signature, timestamp, callbackUrl, secretKey } = input;
  if (typeof signature !== 'string' || !SIGNATURE_FORMAT.test(signature)) {
    return { valid: false, error: 'Missing or malformed Shop-Signature' };
  }
  if (typeof timestamp !== 'string' || !TIMESTAMP_FORMAT.test(timestamp)) {
    return { valid: false, error: 'Missing or malformed Shop-Timestamp' };
  }
  const expected = Buffer.from(signKauflandRequest('POST', callbackUrl, rawBody, timestamp, secretKey));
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

const ORDER_EVENTS = new Set(['order_new', 'order_unit_new', 'order_unit_status_changed']);
const RETURN_EVENTS = new Set(['return_new', 'return_status_changed', 'return_unit_status_changed']);
const UNIT_EVENTS = new Set([
  'item_unit_new',
  'item_unit_changed',
  'item_unit_deleted',
  'item_unit_out_of_stock',
  'item_unit_live',
  'item_unit_not_live',
]);

// Most notifications only say WHICH resource changed: fetch it from the Seller API afterwards.
// item_unit_* and buy_box_changed events also carry data in `payload`. Every field is untrusted.
export function handleEvent(body: Record<string, unknown>): void {
  const event = typeof body.event_name === 'string' ? body.event_name : '';
  const payload = isObject(body.payload) ? body.payload : {};
  if (ORDER_EVENTS.has(event)) {
    console.log(`${event}: fetch ${text(body.resource)} (${text(body.storefront)})`);
  } else if (RETURN_EVENTS.has(event)) {
    console.log(`${event}: fetch ${text(body.resource)}`);
  } else if (UNIT_EVENTS.has(event)) {
    console.log(`${event}: unit ${text(payload.id_unit)} amount ${text(payload.amount)}`);
  } else if (event === 'buy_box_changed') {
    console.log(`buy_box_changed: product ${text(payload.id_product)} ${text(payload.buy_box_change)}`);
  } else {
    console.log(`Unhandled Kaufland event: ${text(body.event_name)}`);
  }
}
