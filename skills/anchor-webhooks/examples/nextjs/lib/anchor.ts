// Generated with: anchor-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// Standard base64 of the 40-character hex digest: 54 characters plus "=="
const SIGNATURE_FORMAT = /^[A-Za-z0-9+/]{54}==$/;

/**
 * Verify an Anchor webhook signature.
 *
 * Anchor sends `x-anchor-signature`: base64 of the lowercase HEX TEXT of the HMAC-SHA1 of the raw
 * request body bytes, keyed with the webhook's token (UTF-8). Not base64 of the raw digest bytes.
 */
export function verifyAnchorSignature(
  rawBody: Buffer,
  signatureHeader: string | null | undefined,
  token: string
): boolean {
  // Validate the exact format before comparing
  if (typeof signatureHeader !== 'string' || !SIGNATURE_FORMAT.test(signatureHeader)) return false;
  const hex = crypto.createHmac('sha1', token).update(rawBody).digest('hex');
  const expected = Buffer.from(Buffer.from(hex, 'utf8').toString('base64'));
  const received = Buffer.from(signatureHeader);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const ACCOUNT_EVENTS = new Set(['account.opened', 'account.closed', 'account.frozen', 'account.unfrozen']);
const INCOMING_EVENTS = new Set([
  'payin.received',
  'payment.received',
  'payment.settled',
  'nip.inbound.received',
  'nip.inbound.completed',
  'nip.incomingTransfer.received',
]);
const TRANSFER_EVENTS = new Set([
  'nip.transfer.initiated',
  'nip.transfer.successful',
  'nip.transfer.failed',
  'nip.transfer.reversed',
  'book.transfer.initiated',
  'book.transfer.successful',
  'book.transfer.failed',
]);

// JSON:API references to the related resources, e.g. "payIn=PayIn:1731..."
function describeRelationships(data: Record<string, unknown>): string {
  if (!isObject(data.relationships)) return '';
  const refs: string[] = [];
  for (const [name, rel] of Object.entries(data.relationships)) {
    if (!isObject(rel) || !isObject(rel.data)) continue;
    const { type, id } = rel.data;
    if (typeof type === 'string' && typeof id === 'string') refs.push(`${name}=${type}:${id}`);
  }
  return refs.length ? ` (${refs.join(', ')})` : '';
}

// Every field is untrusted: read through type checks, never assume a shape
export function handleEvent(data: Record<string, unknown>): void {
  const type = typeof data.type === 'string' ? data.type : 'unknown';
  const related = describeRelationships(data);
  if (ACCOUNT_EVENTS.has(type)) {
    console.log(`${type}: account event${related}`);
  } else if (INCOMING_EVENTS.has(type)) {
    // payment.settled / nip.inbound.completed mean the money is in the deposit account
    console.log(`${type}: incoming money${related}`);
  } else if (TRANSFER_EVENTS.has(type)) {
    console.log(`${type}: transfer update${related}`);
  } else if (type.startsWith('customer.')) {
    console.log(`${type}: customer update${related}`);
  } else {
    console.log(`Unhandled Anchor event: ${type}`);
  }
}
