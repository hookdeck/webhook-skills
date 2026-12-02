// Generated with: lumos-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

/**
 * Constant-time comparison of two strings. timingSafeEqual throws on unequal
 * lengths, so check the lengths first (this only leaks the secret's length).
 */
function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/**
 * Compact JSON as Lumos's Python sample produces it: no whitespace between keys
 * and values, and non-ASCII characters escaped as \uXXXX (json.dumps default).
 */
function compactJson(rawBody: string): string {
  return JSON.stringify(JSON.parse(rawBody)).replace(
    /[\u0080-\uffff]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
  );
}

/**
 * Verify X-Lumos-Webhook-Signature: `ts=<unix ms>,sig:v1=<hex>[,sig:v1=<hex>...]`.
 * Scheme v1 is the hex HMAC-SHA256 of `{ts}:{body as compact JSON}`, keyed with the
 * webhook's signing secret. A match on any sig:v1 value passes.
 */
export function verifyLumosSignature(
  rawBody: string,
  header: string | null | undefined,
  secret: string | undefined
): boolean {
  if (!secret || typeof header !== 'string') return false;
  const [tsPart, ...sigParts] = header.split(',');
  if (!tsPart || !tsPart.startsWith('ts=') || !/^\d+$/.test(tsPart.slice(3))) return false;
  const signatures = sigParts.filter((p) => p.startsWith('sig:v1=')).map((p) => p.slice(7));
  if (signatures.length === 0) return false;

  let compact: string;
  try {
    compact = compactJson(rawBody);
  } catch {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${tsPart.slice(3)}:${compact}`, 'utf8')
    .digest('hex');
  return signatures.some((sig) => safeEqual(sig, expected));
}

/**
 * Optional custom header you add to the webhook in Lumos (for example an API key).
 * The header name is yours to choose (LUMOS_WEBHOOK_HEADER, default Authorization)
 * and the WHOLE value is compared with LUMOS_WEBHOOK_SECRET. No "Bearer " prefix is
 * stripped or parsed.
 */
export function verifyLumosRequest(
  headers: Headers,
  headerName: string = process.env.LUMOS_WEBHOOK_HEADER || 'Authorization',
  secret: string | undefined = process.env.LUMOS_WEBHOOK_SECRET
): boolean {
  if (!secret) return false; // never accept when unconfigured
  const received = headers.get(headerName); // Headers lookup is case-insensitive
  return Boolean(received) && safeEqual(received as string, secret);
}

/**
 * Every configured check must pass, and at least one must be configured:
 * LUMOS_WEBHOOK_SIGNING_SECRET (the signature) and/or LUMOS_WEBHOOK_SECRET (the header).
 */
export function authenticateLumos(headers: Headers, rawBody: string): boolean {
  const signingSecret = process.env.LUMOS_WEBHOOK_SIGNING_SECRET;
  const headerSecret = process.env.LUMOS_WEBHOOK_SECRET;
  if (!signingSecret && !headerSecret) return false;
  if (signingSecret && !verifyLumosSignature(rawBody, headers.get('x-lumos-webhook-signature'), signingSecret)) {
    return false;
  }
  if (headerSecret && !verifyLumosRequest(headers)) return false;
  return true;
}
