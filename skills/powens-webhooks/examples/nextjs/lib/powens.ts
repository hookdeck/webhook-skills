// Generated with: powens-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// BI-Signature is the standard (padded) base64 of a 32-byte digest: 43 characters plus "="
const SIGNATURE_FORMAT = /^[A-Za-z0-9+/]{43}=$/;
// BI-Signature-Date is a UTC ISO 8601 datetime, e.g. 2022-06-27T11:08:52.577831Z
const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?$/;

/**
 * The path Powens signs: the path of the webhook URL you registered, without the query string.
 * It comes from configuration (POWENS_WEBHOOK_URL), NOT from the incoming request: proxies,
 * tunnels and Hookdeck change the path your server sees.
 */
export function signedPathFromUrl(webhookUrl: string | undefined): string | null {
  if (!webhookUrl) return null;
  try {
    return new URL(webhookUrl).pathname;
  } catch {
    return null;
  }
}

export interface VerifyInput {
  rawBody: Buffer;
  signature: string | null | undefined;
  date: string | null | undefined;
  path: string;
  secret: string;
}

export interface VerifyResult {
  valid: boolean;
  error?: string;
}

/**
 * Verify a Powens webhook sent through an auth provider of type hmac_signature.
 *
 * BI-Signature = base64(HMAC-SHA256(secret_key, "POST." + <path> + "." + <BI-Signature-Date> + "." + <raw body>))
 */
export function verifyPowensSignature(input: VerifyInput): VerifyResult {
  const { rawBody, signature, date, path, secret } = input;
  // Validate the format first: Buffer.from(x, 'base64') silently drops bad characters
  if (typeof signature !== 'string' || !SIGNATURE_FORMAT.test(signature)) {
    return { valid: false, error: 'Missing or malformed BI-Signature' };
  }
  if (typeof date !== 'string' || !DATE_FORMAT.test(date)) {
    return { valid: false, error: 'Missing or malformed BI-Signature-Date' };
  }
  const expected = Buffer.from(
    crypto.createHmac('sha256', secret).update(`POST.${path}.${date}.`).update(rawBody).digest('base64')
  );
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  return { valid: true };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown';

/**
 * The body is the event's data and does NOT name the event: Powens knows it from the webhook
 * registration. Several events share a shape (CONNECTION_SYNCED and ACCOUNTS_FETCHED both send
 * { user, connection }), so register a separate URL per event if you must tell them apart.
 * Every field is untrusted.
 */
export function handleEvent(body: Record<string, unknown>): void {
  if (isObject(body.connection) && isObject(body.user)) {
    const accounts = Array.isArray(body.connection.accounts) ? body.connection.accounts.length : 0;
    console.log(
      `Connection ${text(body.connection.id)} of user ${text(body.user.id)}: ${accounts} account(s) (CONNECTION_SYNCED / ACCOUNTS_FETCHED)`
    );
  } else if ('id_connection' in body && 'balance' in body) {
    console.log(`Bank account ${text(body.id)} of connection ${text(body.id_connection)} (ACCOUNT_* event)`);
  } else if ('id_connector' in body && 'id_user' in body) {
    console.log(`Connection ${text(body.id)} of user ${text(body.id_user)} (e.g. CONNECTION_DELETED)`);
  } else {
    console.log(`Powens webhook data with keys: ${Object.keys(body).slice(0, 10).join(', ')}`);
  }
}
