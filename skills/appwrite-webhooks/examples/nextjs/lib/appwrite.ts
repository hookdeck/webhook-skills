// Generated with: appwrite-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// X-Appwrite-Webhook-Signature-256 is "sha256=" plus 64 lowercase hex characters
const SIGNATURE_FORMAT = /^sha256=[0-9a-f]{64}$/;
// Appwrite's delivery ids are 32-character hex strings; accept any plain id without dots
const DELIVERY_ID_FORMAT = /^[A-Za-z0-9_-]{1,255}$/;
// Unix time in seconds: digits only, checked before it is used
const TIMESTAMP_FORMAT = /^\d{1,12}$/;
// No timestamp window unless APPWRITE_WEBHOOK_TOLERANCE_SECONDS is set
export const DEFAULT_TOLERANCE_SECONDS = 0;

export interface VerifyInput {
  rawBody: Buffer;
  deliveryId: string | null | undefined;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  secret: string;
  toleranceSeconds?: number;
  now?: number;
}

export interface VerifyResult {
  valid: boolean;
  error?: string;
}

/**
 * Verify an Appwrite webhook (Appwrite Cloud and self-hosted 2.8+).
 *
 * X-Appwrite-Webhook-Signature-256 = "sha256=" + hex HMAC-SHA256(signature key,
 * "<X-Appwrite-Webhook-Delivery-Id>.<X-Appwrite-Webhook-Timestamp>.<raw body>").
 */
export function verifyAppwriteWebhook(input: VerifyInput): VerifyResult {
  const { rawBody, deliveryId, timestamp, signature, secret } = input;
  if (typeof signature !== 'string' || !SIGNATURE_FORMAT.test(signature)) {
    return { valid: false, error: 'Missing or malformed X-Appwrite-Webhook-Signature-256' };
  }
  if (typeof deliveryId !== 'string' || !DELIVERY_ID_FORMAT.test(deliveryId)) {
    return { valid: false, error: 'Missing or malformed X-Appwrite-Webhook-Delivery-Id' };
  }
  if (typeof timestamp !== 'string' || !TIMESTAMP_FORMAT.test(timestamp)) {
    return { valid: false, error: 'Missing or malformed X-Appwrite-Webhook-Timestamp' };
  }

  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${deliveryId}.${timestamp}.`)
    .update(rawBody)
    .digest('hex');
  const expected = Buffer.from(`sha256=${digest}`);
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }

  // Optional window (APPWRITE_WEBHOOK_TOLERANCE_SECONDS): 0, the default, skips the check.
  // Appwrite signs a fresh timestamp on every attempt and recommends 300 seconds; behind Hookdeck,
  // retries and replays resend the original timestamp, so leave it off (or wide) there
  const tolerance = input.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (tolerance > 0) {
    const nowSeconds = Math.floor((input.now ?? Date.now()) / 1000);
    if (Math.abs(nowSeconds - Number(timestamp)) > tolerance) {
      return { valid: false, error: 'Timestamp outside the tolerance window' };
    }
  }
  return { valid: true };
}

/**
 * Optional timestamp window, read from APPWRITE_WEBHOOK_TOLERANCE_SECONDS.
 * Unset or 0 = no window (the default). A positive whole number of seconds rejects timestamps
 * further than that from now. Appwrite recommends 300 (5 minutes).
 */
export function toleranceFromEnv(): number {
  const value = process.env.APPWRITE_WEBHOOK_TOLERANCE_SECONDS;
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : DEFAULT_TOLERANCE_SECONDS;
}

/**
 * X-Appwrite-Webhook-Events lists every name the event matches, comma-separated and most
 * specific first. It is NOT signed: use it for routing only, never for authorization.
 */
export function parseEvents(header: string | null | undefined): string[] {
  if (typeof header !== 'string') return [];
  return header
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown) => (typeof value === 'string' ? value : 'unknown');

// The body is the resource the event is about (a User, Row, File...); every field is untrusted
export function handleEvent(events: string[], body: Record<string, unknown>): void {
  const has = (name: string) => events.includes(name);
  if (has('users.*.create')) {
    console.log(`User created: ${text(body.$id)} (${text(body.email)})`);
  } else if (has('users.*.delete')) {
    console.log(`User deleted: ${text(body.$id)}`);
  } else if (has('users.*.sessions.*.create')) {
    console.log(`Session created for user ${text(body.userId)}`);
  } else if (has('tablesdb.*.tables.*.rows.*.create') || has('databases.*.collections.*.documents.*.create')) {
    // tablesdb.* replaces the legacy databases.*.collections.*.documents.* names
    console.log(`Row created: ${text(body.$id)} in table ${text(body.$tableId ?? body.$collectionId)}`);
  } else if (has('tablesdb.*.tables.*.rows.*.update') || has('databases.*.collections.*.documents.*.update')) {
    console.log(`Row updated: ${text(body.$id)}`);
  } else if (has('buckets.*.files.*.create')) {
    // Fires for every 5MB chunk: the file is complete when chunksUploaded equals chunksTotal
    const done = typeof body.chunksTotal === 'number' && body.chunksUploaded === body.chunksTotal;
    console.log(`File ${text(body.$id)} uploaded${done ? '' : ' (chunk)'}`);
  } else {
    console.log(`Unhandled Appwrite event: ${events[0] || '(none)'}`);
  }
}
