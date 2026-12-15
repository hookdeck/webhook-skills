// Generated with: teamtailor-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// TT-Signature (signature version v2) is standard base64 of "t=<timestamp>,v2=<64 lowercase hex>"
const BASE64_FORMAT = /^[A-Za-z0-9+/]+={0,2}$/;
const DECODED_FORMAT = /^t=(\d+),v2=([0-9a-f]{64})$/;

export interface VerificationResult {
  valid: boolean;
  error?: string;
}

export interface ParsedSignature {
  valid: boolean;
  timestamp?: string;
  signature?: string;
}

/**
 * Decode a TT-Signature header strictly.
 * Validate the alphabet and length BEFORE decoding: Buffer.from(x, 'base64') skips bad characters.
 */
export function parseTeamtailorSignature(header: string | null | undefined): ParsedSignature {
  if (!header || header.length > 256 || header.length % 4 !== 0 || !BASE64_FORMAT.test(header)) {
    return { valid: false };
  }
  const decoded = Buffer.from(header, 'base64');
  // Re-encode to reject non-canonical base64 (stray bits in the last character)
  if (decoded.toString('base64') !== header) return { valid: false };
  const match = DECODED_FORMAT.exec(decoded.toString('latin1'));
  return match ? { valid: true, timestamp: match[1], signature: match[2] } : { valid: false };
}

/**
 * Verify a Teamtailor company webhook signature (v2).
 *
 * v2 = hex(HMAC-SHA256(signature key, "<t>.<raw body>")), keyed with the webhook's signature key
 * as UTF-8. The deprecated v1 scheme (an HMAC of the resource id only) is not accepted.
 */
export function verifyTeamtailorSignature(
  rawBody: Buffer,
  signatureHeader: string | null | undefined,
  signatureKey: string
): VerificationResult {
  if (!signatureHeader) return { valid: false, error: 'Missing TT-Signature header' };
  const parsed = parseTeamtailorSignature(signatureHeader);
  if (!parsed.valid || !parsed.timestamp || !parsed.signature) {
    return { valid: false, error: 'Malformed TT-Signature header (is the webhook set to v2?)' };
  }
  const expected = Buffer.from(
    crypto.createHmac('sha256', signatureKey).update(`${parsed.timestamp}.`).update(rawBody).digest('hex')
  );
  const received = Buffer.from(parsed.signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  return { valid: true };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown';

// Every field of the body is untrusted: read through type checks, never assume a shape
export function handleEvent(payload: Record<string, unknown>): void {
  const event = typeof payload.event_name === 'string' ? payload.event_name : '(none)';
  const data = isObject(payload.data) ? payload.data : {};
  const attributes = isObject(data.attributes) ? data.attributes : {};
  switch (event) {
    case 'candidate.create':
    case 'candidate.update':
      console.log(`${event}: candidate ${text(data.id)} ${text(attributes.email)}`);
      break;
    case 'job.create':
    case 'job.update':
      console.log(`${event}: job ${text(data.id)} "${text(attributes.title)}" (${text(attributes.status)})`);
      break;
    case 'job_application.create':
    case 'job_application.update':
      // Respect transparent_recruiting_visible_at before telling a candidate about a rejection
      console.log(`${event}: job application ${text(data.id)}`);
      break;
    case 'candidate.destroy':
    case 'job.destroy':
    case 'job_application.destroy':
      console.log(`${event}: ${text(data.type)} ${text(data.id)} deleted`);
      break;
    case 'audit_event.create':
      // Audit event fields sit directly in payload, with snake_case keys
      console.log(
        `audit_event.create: ${text(payload.action)} ${text(payload.source_type)} ${text(payload.source_id)} by ${text(payload.actor_label)}`
      );
      break;
    default:
      console.log(`Unhandled Teamtailor event: ${event}`);
  }
}
