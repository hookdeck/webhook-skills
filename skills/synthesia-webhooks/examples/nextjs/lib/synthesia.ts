// Generated with: synthesia-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// Synthesia-Signature is the 64-character lowercase hex of a 32-byte digest
const SIG_RE = /^[0-9a-f]{64}$/;

/**
 * Verify a Synthesia webhook signature.
 *
 * hex(HMAC-SHA256(webhook_secret, Synthesia-Timestamp + "." + raw body))
 */
export function verifySynthesiaSignature(
  rawBody: Buffer,
  signature: string | null | undefined,
  timestamp: string | null | undefined,
  secret: string | undefined
): boolean {
  if (!signature || !timestamp || !secret || !SIG_RE.test(signature)) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('hex');

  // Both are 64 ASCII characters here, so the lengths always match
  return crypto.timingSafeEqual(
    Buffer.from(signature, 'latin1'),
    Buffer.from(expected, 'latin1')
  );
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * The timestamp is Unix seconds.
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
