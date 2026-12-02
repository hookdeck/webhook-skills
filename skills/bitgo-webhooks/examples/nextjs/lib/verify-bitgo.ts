// Generated with: bitgo-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// BitGo signs notifications with X-Signature-SHA256 once the enterprise (or
// organization) has a webhook secret from POST /api/v2/webhook/secret. BitGo's
// Crypto-as-a-Service guide: compute an HMAC-SHA256 of the raw request body with
// your secret and compare it to the header (64 lowercase hex characters).
// Notifications triggered before the secret existed carry no header.

/** Verify X-Signature-SHA256 against the exact bytes BitGo sent. */
export function verifyBitGoSignature(
  rawBody: Buffer | string,
  signature: string | null | undefined,
  secret: string | null | undefined
): boolean {
  const key = String(secret ?? '').trim();
  // SHA-256 is 32 bytes: 64 hex characters.
  const match = /^([0-9a-fA-F]{64})$/.exec(String(signature ?? '').trim());
  if (!key || !match) return false;
  const expected = crypto.createHmac('sha256', key).update(rawBody).digest();
  return crypto.timingSafeEqual(Buffer.from(match[1], 'hex'), expected);
}

export interface BitGoEvent {
  type?: string;
  /** txRequest and txRequestTransaction name the type here instead of `type`. */
  webhookType?: string;
  wallet?: string;
  walletId?: string;
  coin?: string;
  transfer?: string;
  hash?: string;
  state?: string;
  simulation?: boolean;
  [key: string]: unknown;
}

/**
 * Each webhook carries one type. In tradeOrder bodies `type` is the order type, so
 * give trade order webhooks their own path. Fetch the transfer from BitGo's API
 * before acting on it.
 */
export function handleBitGoEvent(event: BitGoEvent) {
  const type = event.webhookType ?? event.type;
  const wallet = event.wallet ?? event.walletId;
  console.log(`BitGo ${type} webhook for wallet ${wallet}`);
  return { received: true, type, wallet };
}
