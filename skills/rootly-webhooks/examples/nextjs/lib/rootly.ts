// Generated with: rootly-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

const TIMESTAMP_RE = /^\d+$/;
const SIG_RE = /^[0-9a-fA-F]{64}$/; // hex of a 32-byte HMAC-SHA256 digest

export interface ParsedRootlySignature {
  timestamp: string;
  signatures: string[];
}

/**
 * Parse an X-Rootly-Signature header: "t=<unix seconds>,v1=<hex>".
 * Returns null when the header is missing or malformed.
 */
export function parseRootlySignature(header: string | null | undefined): ParsedRootlySignature | null {
  if (typeof header !== 'string' || header === '') return null;

  let timestamp: string | null = null;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (key === 't') {
      if (timestamp !== null) return null; // more than one timestamp
      timestamp = value;
    } else if (key === 'v1') {
      signatures.push(value);
    }
  }

  if (timestamp === null || !TIMESTAMP_RE.test(timestamp) || signatures.length === 0) {
    return null;
  }
  return { timestamp, signatures };
}

/**
 * Verify a Rootly webhook signature.
 *
 * hex(HMAC-SHA256(signing_secret, t + raw body)), with NO separator
 * between the timestamp and the body.
 */
export function verifyRootlySignature(
  rawBody: Buffer,
  header: string | null | undefined,
  secret: string | undefined
): boolean {
  if (!secret) return false;
  const parsed = parseRootlySignature(header);
  if (!parsed) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(parsed.timestamp, 'utf8'), rawBody]))
    .digest();

  // Validate the format before decoding, then compare in constant time
  return parsed.signatures.some((sig) => {
    if (!SIG_RE.test(sig)) return false;
    const received = Buffer.from(sig, 'hex');
    if (received.length !== expected.length) return false;
    try {
      return crypto.timingSafeEqual(received, expected);
    } catch {
      return false;
    }
  });
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * The timestamp is Unix SECONDS.
 */
export function isTimestampFresh(
  timestamp: string,
  toleranceSeconds: number | undefined,
  nowSeconds: number = Date.now() / 1000
): boolean {
  if (!toleranceSeconds || toleranceSeconds <= 0) return true;
  if (!TIMESTAMP_RE.test(timestamp)) return false;
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}
