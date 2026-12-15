// Generated with: printful-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// x-pf-webhook-signature is the hex HMAC-SHA256 digest: 64 hex characters
const SIG_RE = /^[0-9a-f]{64}$/i;
// Printful returns secret_key as a hex string (an even number of hex characters)
const HEX_KEY_RE = /^(?:[0-9a-f]{2})+$/i;

/**
 * Is the configured secret a usable hex string?
 * Buffer.from(str, 'hex') silently truncates at the first bad character,
 * so check before decoding.
 */
export function isHexSecret(secretHex: string | null | undefined): boolean {
  return typeof secretHex === 'string' && HEX_KEY_RE.test(secretHex);
}

/**
 * Verify a Printful API v2 webhook signature.
 *
 * hex(HMAC-SHA256(key = hex-decoded secret_key, msg = raw body bytes))
 */
export function verifyPrintfulSignature(
  rawBody: Buffer,
  signature: string | null | undefined,
  secretHex: string | null | undefined
): boolean {
  if (typeof signature !== 'string' || !SIG_RE.test(signature)) {
    return false;
  }
  if (typeof secretHex !== 'string' || !isHexSecret(secretHex)) {
    return false;
  }

  // The HMAC key is the decoded bytes, NOT the hex text
  const key = Buffer.from(secretHex, 'hex');
  const expected = crypto.createHmac('sha256', key).update(rawBody).digest();
  const received = Buffer.from(signature, 'hex');

  // Both are 32 bytes after the format check; keep the length guard anyway
  if (received.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(received, expected);
}
