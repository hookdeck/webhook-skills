// Generated with: salesforge-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// v1 is the lowercase hex HMAC-SHA256 digest (64 characters)
const SIG_RE = /^[0-9a-f]{64}$/;
// t is a Unix timestamp in seconds
const TIMESTAMP_RE = /^[0-9]+$/;
const DOT = Buffer.from('.', 'utf8');

export interface SignatureHeaderParts {
  t: string[];
  v1: string[];
}

export interface VerificationResult {
  valid: boolean;
  error?: string;
  timestamp?: string;
}

/**
 * Parse `t=<unix seconds>,v1=<hex>`: split on ',', then each part on its first '='.
 * Values are kept exactly as received (no trimming or re-formatting).
 */
export function parseSignatureHeader(header: string): SignatureHeaderParts {
  const parsed: SignatureHeaderParts = { t: [], v1: [] };
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const key = part.slice(0, i);
    const value = part.slice(i + 1);
    if (key === 't') parsed.t.push(value);
    else if (key === 'v1') parsed.v1.push(value);
  }
  return parsed;
}

/**
 * Verify a Salesforge webhook signature.
 *
 * v1 = hex(HMAC-SHA256(key = whole signingSecret incl. whsec_ prefix,
 *                      msg = event_id + "." + t + "." + raw body))
 */
export function verifySalesforgeSignature(
  rawBody: Buffer,
  signatureHeader: string | null,
  eventId: string | null,
  secret: string | undefined
): VerificationResult {
  if (!signatureHeader) return { valid: false, error: 'Missing signature header' };
  if (!eventId) return { valid: false, error: 'Missing event ID header' };
  if (!secret) return { valid: false, error: 'Signing secret not configured' };

  const { t, v1 } = parseSignatureHeader(signatureHeader);
  if (t.length !== 1 || !TIMESTAMP_RE.test(t[0])) {
    return { valid: false, error: 'Malformed signature header' };
  }
  // Check the format before comparing anything
  const candidates = v1.filter((sig) => SIG_RE.test(sig));
  if (candidates.length === 0) return { valid: false, error: 'Malformed signature header' };

  // Build the signed message as bytes; header values are used exactly as received
  const message = Buffer.concat([
    Buffer.from(eventId, 'latin1'),
    DOT,
    Buffer.from(t[0], 'latin1'),
    DOT,
    rawBody,
  ]);
  // The key is the whole secret string as UTF-8 (do NOT strip or decode whsec_)
  const expected = Buffer.from(
    crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(message).digest('hex'),
    'latin1'
  );

  const matched = candidates.some((sig) => {
    const received = Buffer.from(sig, 'latin1');
    if (received.length !== expected.length) return false;
    try {
      return crypto.timingSafeEqual(received, expected);
    } catch {
      return false;
    }
  });

  return matched ? { valid: true, timestamp: t[0] } : { valid: false, error: 'Signature mismatch' };
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * The timestamp is Unix SECONDS.
 */
export function isTimestampFresh(
  timestamp: string,
  toleranceSeconds: number | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): boolean {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!TIMESTAMP_RE.test(timestamp)) {
    return false;
  }
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}
