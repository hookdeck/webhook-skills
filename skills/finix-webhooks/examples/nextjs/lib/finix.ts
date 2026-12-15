// Generated with: finix-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

const TIMESTAMP_FORMAT = /^\d+$/;
const SIG_FORMAT = /^[0-9a-fA-F]{64}$/;

/**
 * Optional timestamp window, read from FINIX_WEBHOOK_TOLERANCE_SECONDS.
 * Unset or 0 = no window (the default). A positive whole number of seconds rejects timestamps
 * further than that from now. Finix recommends 300 (5 minutes); leave it off (or wide) behind
 * Hookdeck, whose retries and replays resend the original timestamp.
 */
export function toleranceFromEnv(): number {
  const value = process.env.FINIX_WEBHOOK_TOLERANCE_SECONDS;
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 0;
}

export interface ParsedFinixSignature {
  timestamp: string;
  sigs: string[];
}

/**
 * Parse `Finix-Signature: timestamp=<epoch seconds>, sig=<hex>`.
 * Finix's docs say to accept the event if ANY provided signature matches, so every `sig=` entry
 * is collected.
 */
export function parseFinixSignature(header: string | null | undefined): ParsedFinixSignature | null {
  if (typeof header !== 'string' || header === '') return null;
  let timestamp: string | null = null;
  const sigs: string[] = [];
  for (const part of header.split(',')) {
    const pair = part.replace(/^[ \t]+|[ \t]+$/g, '');
    const eq = pair.indexOf('=');
    if (eq === -1) return null;
    const key = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    if (key === 'timestamp') {
      if (timestamp !== null || !TIMESTAMP_FORMAT.test(value)) return null;
      timestamp = value;
    } else if (key === 'sig') {
      if (!SIG_FORMAT.test(value)) return null;
      sigs.push(value.toLowerCase()); // Finix: compare case-insensitively
    } else {
      return null;
    }
  }
  return timestamp !== null && sigs.length > 0 ? { timestamp, sigs } : null;
}

export interface VerificationResult {
  valid: boolean;
  error?: string;
}

export interface VerifyOptions {
  /** Reject timestamps further than this many seconds from now; 0 (the default) = no window */
  toleranceSeconds?: number;
  nowSeconds?: number;
}

/**
 * Verify a Finix webhook signature: hex HMAC-SHA256 of `<timestamp>:<raw body>`, keyed with
 * the webhook's signing key as UTF-8 text (not hex-decoded).
 */
export function verifyFinixSignature(
  rawBody: Buffer,
  header: string | null | undefined,
  signingKey: string,
  options: VerifyOptions = {}
): VerificationResult {
  const toleranceSeconds = options.toleranceSeconds ?? 0;
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!header) return { valid: false, error: 'Missing Finix-Signature header' };
  const parsed = parseFinixSignature(header);
  if (!parsed) return { valid: false, error: 'Malformed Finix-Signature header' };

  const expected = Buffer.from(
    crypto.createHmac('sha256', signingKey).update(`${parsed.timestamp}:`, 'utf8').update(rawBody).digest('hex')
  );
  const matched = parsed.sigs.some((sig) => {
    const received = Buffer.from(sig);
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  });
  if (!matched) return { valid: false, error: 'Signature mismatch' };

  // The timestamp is signed, so it can be trusted once a signature matches
  if (toleranceSeconds > 0 && Math.abs(nowSeconds - Number(parsed.timestamp)) > toleranceSeconds) {
    return { valid: false, error: 'Timestamp outside the tolerance window' };
  }
  return { valid: true };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

// The resource is in _embedded under its plural name (e.g. _embedded.transfers[0])
function embeddedResource(body: Record<string, unknown>): Record<string, unknown> {
  if (!isObject(body._embedded)) return {};
  for (const value of Object.values(body._embedded)) {
    if (Array.isArray(value) && isObject(value[0])) return value[0];
  }
  return {};
}

// Finix events are identified by entity + type, e.g. entity "transfer", type "created"
export function handleEvent(body: Record<string, unknown> & { entity: string; type: string }): void {
  const event = `${body.entity}.${body.type}`;
  const resource = embeddedResource(body);
  const id = str(resource.id) || 'unknown';
  const state = str(resource.state) || 'unknown';
  switch (event) {
    case 'transfer.created':
    case 'transfer.updated': {
      const amount = typeof resource.amount === 'number' ? resource.amount : 'unknown';
      const currency = str(resource.currency);
      console.log(`${event}: transfer ${id} for ${amount}${currency ? ` ${currency}` : ''} is ${state}`);
      break;
    }
    case 'authorization.created':
    case 'authorization.updated':
      console.log(`${event}: authorization ${id} is ${state}`);
      break;
    case 'dispute.created':
    case 'dispute.updated':
      console.log(`${event}: dispute ${id} is ${state}`);
      break;
    case 'merchant.created':
    case 'merchant.updated':
    case 'merchant.underwritten':
      console.log(`${event}: merchant ${id} onboarding_state ${str(resource.onboarding_state) || 'unknown'}`);
      break;
    default:
      console.log(`Unhandled Finix event: ${event}`);
  }
}
