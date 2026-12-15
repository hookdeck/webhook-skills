// Generated with: docuseal-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// X-Docuseal-Signature: <unix seconds>.<64 lowercase hex>
const SIGNATURE_HEADER_FORMAT = /^(\d+)\.([0-9a-f]{64})$/;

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
 * Optional timestamp window, read from DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS.
 * Unset or 0 = no window (the default). A positive whole number of seconds rejects timestamps
 * further than that from now. DocuSeal's sample uses 300 (5 minutes); leave it off (or wide)
 * behind Hookdeck, whose retries and replays resend the original timestamp.
 */
export function toleranceFromEnv(): number {
  const value = process.env.DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS;
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 0;
}

/**
 * Verify a DocuSeal webhook signature (HMAC mode).
 *
 * DocuSeal sends `X-Docuseal-Signature: <timestamp>.<hex>`, where hex is the HMAC-SHA256 of
 * `<timestamp>.<raw body>`, keyed with the whole whsec_... secret as UTF-8 (prefix included,
 * not base64-decoded).
 */
export function verifyDocusealSignature(
  rawBody: Buffer,
  header: string | null | undefined,
  secret: string,
  options: VerifyOptions = {}
): VerificationResult {
  const toleranceSeconds = options.toleranceSeconds ?? 0;
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!header) return { valid: false, error: 'Missing signature header' };
  // Validate the format first: digits-only timestamp, then exactly 64 lowercase hex characters
  const match = SIGNATURE_HEADER_FORMAT.exec(header);
  if (!match) return { valid: false, error: 'Malformed signature header' };
  const timestamp = match[1];
  const signature = match[2];

  const expected = Buffer.from(
    crypto.createHmac('sha256', secret).update(`${timestamp}.`, 'utf8').update(rawBody).digest('hex')
  );
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  // The timestamp is signed, so it can be trusted once the HMAC matches
  if (toleranceSeconds > 0 && Math.abs(nowSeconds - Number(timestamp)) > toleranceSeconds) {
    return { valid: false, error: 'Timestamp outside the tolerance window' };
  }
  return { valid: true };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
export const idOf = (value: unknown): string | number =>
  typeof value === 'number' || typeof value === 'string' ? value : 'unknown';

const FORM_EVENTS = new Set(['form.viewed', 'form.started', 'form.completed', 'form.declined']);
const SUBMISSION_EVENTS = new Set([
  'submission.created',
  'submission.completed',
  'submission.expired',
  'submission.archived',
]);
const TEMPLATE_EVENTS = new Set(['template.created', 'template.updated', 'template.archived']);

// Every body is { event_type, timestamp, data }; data is a submitter, a submission or a template
export function handleEvent(eventType: string, data: Record<string, unknown>): void {
  if (FORM_EVENTS.has(eventType)) {
    // data is the submitter (one signing party)
    const email = str(data.email) || 'unknown';
    let detail = '';
    const reason = str(data.decline_reason);
    if (eventType === 'form.declined' && reason) detail = `: ${reason}`;
    if (eventType === 'form.completed' && Array.isArray(data.documents)) {
      detail = ` (${data.documents.length} document(s))`;
    }
    console.log(
      `${eventType}: submitter ${idOf(data.id)} <${email}> on submission ${idOf(data.submission_id)}${detail}`
    );
  } else if (SUBMISSION_EVENTS.has(eventType)) {
    const status = str(data.status);
    console.log(`${eventType}: submission ${idOf(data.id)}${status ? ` (${status})` : ''}`);
  } else if (TEMPLATE_EVENTS.has(eventType)) {
    console.log(`${eventType}: template ${idOf(data.id)} "${str(data.name) || 'unknown'}"`);
  } else {
    console.log(`Unhandled DocuSeal event: ${eventType}`);
  }
}
