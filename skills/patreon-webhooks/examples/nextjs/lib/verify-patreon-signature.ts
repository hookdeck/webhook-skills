// Generated with: patreon-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// X-Patreon-Signature is the hex of a 16-byte HMAC-MD5 digest: 32 hex characters
const SIG_RE = /^[0-9a-fA-F]{32}$/;

/**
 * Verify a Patreon webhook signature.
 *
 * hex(HMAC-MD5(webhook secret, raw body)). MD5, not SHA-256. Nothing else is signed.
 */
export function verifyPatreonSignature(
  rawBody: Buffer,
  signature: string | null | undefined,
  secret: string | undefined
): boolean {
  // Validate the format before decoding: Buffer.from(x, 'hex') silently
  // stops at the first invalid character
  if (!signature || !secret || !SIG_RE.test(signature)) {
    return false;
  }

  const expected = crypto.createHmac('md5', secret).update(rawBody).digest();
  const received = Buffer.from(signature, 'hex');

  // timingSafeEqual throws on unequal lengths, so check first
  if (received.length !== expected.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(received, expected);
  } catch {
    return false;
  }
}
