// Generated with: pandadoc-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// Hex HMAC-SHA256: 64 hex characters (PandaDoc sends lowercase)
const SIGNATURE_FORMAT = /^[0-9a-fA-F]{64}$/;

/**
 * Verify a PandaDoc webhook signature.
 *
 * PandaDoc appends `?signature=<hex>` to the webhook URL: the hex HMAC-SHA256 of the raw request
 * body bytes, keyed with the subscription's shared key (UTF-8). There is no signature header.
 * `signatures` is every value of the `signature` query parameter: exactly one is accepted.
 */
export function verifyPandaDocSignature(rawBody: Buffer, signatures: string[], sharedKey: string): boolean {
  if (signatures.length !== 1) return false; // missing or repeated
  const signature = signatures[0];
  if (!SIGNATURE_FORMAT.test(signature)) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', sharedKey).update(rawBody).digest('hex'));
  const received = Buffer.from(signature.toLowerCase());
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : 'unknown';
}

// Every field is untrusted: read through type checks, never assume a shape
export function handleEvent(item: Record<string, unknown>): void {
  const event = text(item.event);
  const data = isObject(item.data) ? item.data : {};
  const id = text(data.id);
  if (event === 'document_state_changed') {
    console.log(`${event}: document ${id} is now ${text(data.status)}`);
  } else if (event === 'recipient_completed') {
    const by = isObject(data.action_by) ? text(data.action_by.email) : 'unknown';
    console.log(`${event}: ${by} completed document ${id}`);
  } else if (event === 'document_completed_pdf_ready') {
    // Download the signed PDF with the Download Protected Document endpoint
    console.log(`${event}: PDF ready for document ${id}`);
  } else if (event === 'document_updated' || event === 'document_deleted') {
    console.log(`${event}: document ${id}`);
  } else if (event === 'document_creation_failed') {
    const detail = isObject(data.error) ? text(data.error.detail) : 'unknown';
    console.log(`${event}: document ${id} failed: ${detail}`);
  } else {
    console.log(`Unhandled PandaDoc event: ${event}`);
  }
}
