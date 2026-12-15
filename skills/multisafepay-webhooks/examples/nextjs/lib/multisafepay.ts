// Generated with: multisafepay-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// The Auth header is standard base64 of "<timestamp>:<128 lowercase hex chars>" (HMAC-SHA512)
const BASE64_FORMAT = /^[A-Za-z0-9+/]+={0,2}$/;
const DECODED_FORMAT = /^(\d+):([0-9a-f]{128})$/;

export interface VerificationResult {
  valid: boolean;
  error?: string;
}

export interface ParsedAuthHeader {
  valid: boolean;
  timestamp?: string;
  signature?: string;
}

export interface VerifyOptions {
  maxAgeSeconds?: number;
  now?: number;
}

/**
 * Decode an Auth header strictly.
 * Validate the alphabet and length BEFORE decoding: Buffer.from(x, 'base64') skips bad characters.
 */
export function parseAuthHeader(header: string | null | undefined): ParsedAuthHeader {
  if (!header || header.length > 512 || header.length % 4 !== 0 || !BASE64_FORMAT.test(header)) {
    return { valid: false };
  }
  const decoded = Buffer.from(header, 'base64');
  // Re-encode to reject non-canonical base64 (stray bits in the last character)
  if (decoded.toString('base64') !== header) return { valid: false };
  // Split on the FIRST ':' (the regex anchors one digits-only timestamp before it)
  const match = DECODED_FORMAT.exec(decoded.toString('latin1'));
  return match ? { valid: true, timestamp: match[1], signature: match[2] } : { valid: false };
}

/**
 * Verify a MultiSafepay POST notification.
 *
 * signature = hex(HMAC-SHA512(website API key, "<timestamp>:<raw body>")).
 * maxAgeSeconds (optional, 0 = off) rejects old timestamps, like MultiSafepay's SDKs (600 s).
 */
export function verifyMultiSafepaySignature(
  rawBody: Buffer,
  authHeader: string | null | undefined,
  apiKey: string,
  { maxAgeSeconds = 0, now = Date.now() }: VerifyOptions = {}
): VerificationResult {
  if (!authHeader) return { valid: false, error: 'Missing Auth header (GET notifications are unsigned)' };
  const parsed = parseAuthHeader(authHeader);
  if (!parsed.valid || !parsed.timestamp || !parsed.signature) {
    return { valid: false, error: 'Malformed Auth header' };
  }
  const expected = Buffer.from(
    crypto.createHmac('sha512', apiKey).update(`${parsed.timestamp}:`).update(rawBody).digest('hex')
  );
  const received = Buffer.from(parsed.signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  // The timestamp is signed, so it can be trusted for a freshness check (seconds)
  if (maxAgeSeconds > 0 && Number(parsed.timestamp) + maxAgeSeconds < Math.floor(now / 1000)) {
    return { valid: false, error: 'Timestamp too old' };
  }
  return { valid: true };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown';

export function maxAgeFromEnv(): number {
  const value = process.env.MULTISAFEPAY_MAX_AGE_SECONDS;
  return value && /^\d+$/.test(value) ? Number(value) : 0;
}

// The body is the transaction. Every field is untrusted: read through type checks
export function handleNotification(body: Record<string, unknown>): void {
  const status = typeof body.status === 'string' ? body.status : 'unknown';
  const summary = `order ${text(body.order_id)} ${text(body.amount)} ${text(body.currency)}`;
  switch (status) {
    case 'completed':
      // Paid: fulfil the order (once, even if the notification arrives again)
      console.log(`completed: ${summary}`);
      break;
    case 'initialized':
    case 'uncleared':
      console.log(`${status}: ${summary} (waiting for the final status)`);
      break;
    case 'declined':
    case 'cancelled':
    case 'void':
    case 'expired':
      console.log(`${status}: ${summary} (not paid)`);
      break;
    case 'refunded':
    case 'partial_refunded':
      console.log(`${status}: ${summary}`);
      break;
    default:
      console.log(`Unhandled MultiSafepay status: ${status} (${summary})`);
  }
}
