// Generated with: port-io-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// x-port-signature is 'v1,' followed by the 44-character padded base64 of a 32-byte digest
const SIG_RE = /^v1,([A-Za-z0-9+/]{43}=)$/;

/**
 * Verify a Port webhook signature.
 *
 * x-port-signature = 'v1,' + base64(HMAC-SHA256(client_secret, `${x-port-timestamp}.${raw body}`))
 */
export function verifyPortSignature(
  rawBody: Buffer,
  signature: string | null,
  timestamp: string | null,
  secret: string | undefined
): boolean {
  if (!signature || !timestamp || !secret) {
    return false;
  }
  const match = SIG_RE.exec(signature);
  if (!match) {
    return false;
  }

  // Build the signed message as bytes: timestamp header, '.', raw body
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('base64');

  const received = Buffer.from(match[1], 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  if (received.length !== computed.length) {
    return false;
  }
  return crypto.timingSafeEqual(received, computed);
}

/**
 * Optional replay protection. Off unless a positive tolerance is configured,
 * because Hookdeck retries and replays resend the original timestamp.
 * The timestamp is Unix SECONDS.
 */
export function isTimestampFresh(
  timestamp: string,
  toleranceSeconds: number | undefined,
  nowSeconds: number = Date.now() / 1000
): boolean {
  if (!toleranceSeconds || toleranceSeconds <= 0) {
    return true;
  }
  if (!/^\d+$/.test(timestamp)) {
    return false;
  }
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}

/**
 * Port's body is whatever the action/automation payload mapping produces.
 * With the mapping recommended in this skill, automations forward the trigger
 * data's `event` object ({ resourceType, action, context, diff }), and the
 * trigger type is derived from resourceType and which side of diff is null.
 * Bodies without an `event` object are treated as self-service action runs.
 */
export function getPortEventType(body: any): string {
  const event = body.event;
  if (!event || typeof event !== 'object') {
    return 'SELF_SERVICE_ACTION';
  }
  const before = event.diff ? event.diff.before : undefined;
  const after = event.diff ? event.diff.after : undefined;
  if (event.resourceType === 'entity') {
    if (before == null && after != null) return 'ENTITY_CREATED';
    if (before != null && after == null) return 'ENTITY_DELETED';
    if (before != null && after != null) return 'ENTITY_UPDATED';
  }
  if (event.resourceType === 'run') {
    if (before == null && after != null) return 'RUN_CREATED';
    if (before != null && after != null) return 'RUN_UPDATED';
  }
  return 'UNKNOWN';
}
