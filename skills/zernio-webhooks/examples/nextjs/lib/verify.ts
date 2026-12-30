import crypto from 'crypto';

function safeEqual(received: string, expected: string): boolean {
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * The HMAC key of a v2 webhook: the base64-decoded bytes after `whsec_`.
 * A secret you chose yourself that is not `whsec_` + base64 is used as text.
 */
function v2SigningKey(secret: string): Buffer {
  if (secret.startsWith('whsec_')) {
    try {
      return Buffer.from(atob(secret.slice('whsec_'.length)), 'latin1');
    } catch {
      // not base64: the whole secret is the key
    }
  }
  return Buffer.from(secret, 'utf8');
}

/**
 * v2 webhooks (Standard Webhooks): `webhook-signature` holds `v1,<base64>` entries, the
 * HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{raw body}`. The `v1` there is the
 * Standard Webhooks signature version, not the Zernio API version.
 */
function verifyV2Signature(rawBody: string, headers: Headers, secret: string): boolean {
  const id = headers.get('webhook-id');
  const timestamp = headers.get('webhook-timestamp');
  const signatures = headers.get('webhook-signature');
  if (!id || !timestamp || !signatures) return false;

  const key = v2SigningKey(secret);
  if (key.length === 0) return false;

  const expected = crypto
    .createHmac('sha256', key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest('base64');

  return signatures
    .split(' ')
    .some((entry) => entry.startsWith('v1,') && safeEqual(entry.slice(3), expected));
}

function v1SignatureHeader(headers: Headers): string | null {
  return headers.get('x-zernio-signature') || headers.get('x-late-signature');
}

/**
 * v1 webhooks: `X-Zernio-Signature` is the lowercase hex HMAC-SHA256 of the raw body,
 * keyed with the secret as text. `X-Late-Signature` is a legacy alias.
 */
function verifyV1Signature(rawBody: string, headers: Headers, secret: string): boolean {
  const signature = v1SignatureHeader(headers);
  if (!signature) return false;

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeEqual(signature, expected);
}

export function hasSignature(headers: Headers): boolean {
  return Boolean(headers.get('webhook-signature') || v1SignatureHeader(headers));
}

/** Verify a Zernio webhook of either format. */
export function verifyZernioWebhook(
  rawBody: string,
  headers: Headers,
  secret: string | undefined
): boolean {
  if (!secret) return false;
  return headers.get('webhook-signature')
    ? verifyV2Signature(rawBody, headers, secret)
    : verifyV1Signature(rawBody, headers, secret);
}

/**
 * Optional replay protection for v2 webhooks, OFF by default: Hookdeck retries and replays
 * resend the original webhook-timestamp, so a fixed window would reject them.
 * Set ZERNIO_WEBHOOK_TOLERANCE_SECONDS (Zernio's docs use 300) to opt in.
 */
export function isTimestampFresh(headers: Headers): boolean {
  const tolerance = process.env.ZERNIO_WEBHOOK_TOLERANCE_SECONDS || '0';
  if (!/^\d+$/.test(tolerance)) {
    console.warn('ZERNIO_WEBHOOK_TOLERANCE_SECONDS is not a whole number; timestamp check is off');
    return true;
  }
  if (Number(tolerance) === 0 || !headers.get('webhook-signature')) return true;
  return Math.abs(Date.now() / 1000 - Number(headers.get('webhook-timestamp'))) <= Number(tolerance);
}
