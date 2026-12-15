// Generated with: mixmax-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// X-Mixmax-Signature is "v1," followed by the 44-character padded base64 of a 32-byte digest
const SIG_RE = /^v1,[A-Za-z0-9+/]{43}=$/;
// The part of the secret after "whsec_" is standard base64
const SECRET_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * The HMAC key: the secret with "whsec_" removed, base64-decoded.
 * Returns null for a missing or malformed secret, so verification fails closed.
 */
export function signingKey(secret: string | undefined): Buffer | null {
  if (!secret) return null;
  const trimmed = secret.trim();
  const encoded = trimmed.startsWith('whsec_') ? trimmed.slice('whsec_'.length) : trimmed;
  if (!SECRET_RE.test(encoded)) return null;
  const key = Buffer.from(encoded, 'base64');
  return key.length > 0 ? key : null;
}

/**
 * Verify a Mixmax webhook signature.
 *
 * X-Mixmax-Signature = "v1," + base64(HMAC-SHA256(key, "<webhook-id>.<timestamp>.<raw body>"))
 * where key = base64-decode(secret without "whsec_").
 */
export function verifyMixmaxSignature(
  rawBody: Buffer,
  webhookId: string | null,
  timestamp: string | null,
  signature: string | null,
  secret: string | undefined
): boolean {
  if (!webhookId || !timestamp || !signature || !SIG_RE.test(signature)) {
    return false;
  }
  const key = signingKey(secret);
  if (!key) return false;

  // Header values exactly as received (not trimmed or parsed), then the raw body bytes
  const message = Buffer.concat([
    Buffer.from(webhookId, 'latin1'),
    Buffer.from('.', 'utf8'),
    Buffer.from(timestamp, 'latin1'),
    Buffer.from('.', 'utf8'),
    rawBody,
  ]);
  const expected = crypto.createHmac('sha256', key).update(message).digest('base64');

  // Both are 44 ASCII characters here, so the lengths always match
  const received = Buffer.from(signature.slice(3), 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  try {
    return received.length === computed.length && crypto.timingSafeEqual(received, computed);
  } catch {
    return false;
  }
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * X-Mixmax-Timestamp is Unix SECONDS.
 */
export function isTimestampFresh(
  timestamp: string,
  toleranceSeconds: number | undefined,
  nowSeconds: number = Date.now() / 1000
): boolean {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!/^\d+$/.test(timestamp)) {
    return false;
  }
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}
