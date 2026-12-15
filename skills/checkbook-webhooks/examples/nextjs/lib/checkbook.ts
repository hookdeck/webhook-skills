// Generated with: checkbook-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// signature: nonce=<nonce>,signature=<64 lowercase hex>, with optional whitespace after the comma.
// The nonce is printable ASCII without a comma; the signature is a hex SHA-256 HMAC.
const SIGNATURE_HEADER_FORMAT = /^nonce=([\x21-\x2b\x2d-\x7e]{1,256}),[ \t]*signature=([0-9a-f]{64})$/;

export interface ParsedSignature {
  nonce: string;
  signature: string;
}

export function parseSignatureHeader(header: string | null | undefined): ParsedSignature | null {
  if (typeof header !== 'string') return null;
  const match = SIGNATURE_HEADER_FORMAT.exec(header);
  return match ? { nonce: match[1], signature: match[2] } : null;
}

export interface VerificationResult {
  valid: boolean;
  error?: string;
}

/**
 * Verify a Checkbook webhook signature.
 *
 * Checkbook sends `signature: nonce=<nonce>,signature=<hex>`. The hex is the HMAC-SHA256 of the
 * raw request body bytes followed directly by the nonce, keyed with the webhook key (UTF-8 text).
 */
export function verifyCheckbookSignature(
  rawBody: Buffer,
  header: string | null | undefined,
  webhookKey: string
): VerificationResult {
  if (!header) return { valid: false, error: 'Missing signature header' };
  // Validate the format first; never decode an unvalidated value
  const parsed = parseSignatureHeader(header);
  if (!parsed) return { valid: false, error: 'Malformed signature header' };
  const expected = Buffer.from(
    crypto.createHmac('sha256', webhookKey).update(rawBody).update(parsed.nonce, 'utf8').digest('hex')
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

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

// Checkbook names the object in `type`; most webhooks report a new `status` for object `id`
export function handleEvent(body: Record<string, unknown>): void {
  const type = str(body.type);
  const id = str(body.id) || 'unknown';
  const status = str(body.status) || 'unknown';
  switch (type) {
    case 'CHECK': {
      // A payment changed status (IN_PROCESS, PAID, FAILED, PRINTED, VOID, EXPIRED, MAILED, REFUNDED)
      const rail = str(body.deposit_option);
      console.log(`Payment ${id} is ${status}${rail ? ` via ${rail}` : ''}`);
      break;
    }
    case 'INVOICE':
      console.log(`Invoice ${id} is ${status}`);
      break;
    case 'ACCOUNT':
      console.log(`Bank account ${id} is ${status}`);
      break;
    case 'PREFUND_ACCOUNT': {
      // Funds were applied to a wallet: amount and new balance, no status
      const amount = typeof body.amount === 'number' ? body.amount : 'unknown';
      const balance = typeof body.balance === 'number' ? body.balance : 'unknown';
      console.log(`Wallet ${id} received ${amount} (balance ${balance})`);
      break;
    }
    case 'CHECKBOOK':
      console.log(`Checkbook order ${id} is ${status}`);
      break;
    case 'USER':
      console.log(`User ${id} is ${status}`);
      break;
    default:
      console.log(`Unhandled Checkbook webhook type: ${type || '(none)'}`);
  }
}
