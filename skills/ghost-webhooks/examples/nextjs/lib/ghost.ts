// Generated with: ghost-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// X-Ghost-Signature: "sha256=<64 lowercase hex chars>, t=<epoch ms>"
const SIGNATURE_FORMAT = /^sha256=([0-9a-f]{64}), t=(\d+)$/;
const EVENT_FORMAT = /^[a-z]+(\.[a-z]+)+$/;

export interface VerificationResult {
  valid: boolean;
  error?: string;
}

/**
 * Verify a Ghost webhook signature.
 *
 * Ghost signs the raw body with the millisecond timestamp appended directly after it
 * (no separator): hex(HMAC-SHA256(secret, rawBody + t)). The secret is used as UTF-8.
 */
export function verifyGhostSignature(
  rawBody: Buffer,
  signatureHeader: string | null | undefined,
  secret: string
): VerificationResult {
  if (!signatureHeader) return { valid: false, error: 'Missing X-Ghost-Signature header' };
  // Check the exact format first: 64 lowercase hex characters, digits-only timestamp
  const match = SIGNATURE_FORMAT.exec(signatureHeader);
  if (!match) return { valid: false, error: 'Malformed X-Ghost-Signature header' };
  const [, signature, timestamp] = match;
  const expected = Buffer.from(
    crypto.createHmac('sha256', secret).update(rawBody).update(timestamp).digest('hex')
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

const text = (value: unknown): string => (typeof value === 'string' ? value : 'unknown');

/**
 * Name the event. Ghost 6.45+ puts it in the body's top-level `event` field, which is signed.
 * Older Ghost versions send no event name, so register one target URL per event, e.g.
 * /webhooks/ghost?event=post.published (the query string is not signed).
 */
export function eventName(body: Record<string, unknown>, queryEvent: string | null): string | null {
  if (typeof body.event === 'string' && EVENT_FORMAT.test(body.event)) return body.event;
  if (queryEvent && EVENT_FORMAT.test(queryEvent)) return queryEvent;
  return null;
}

// The body is keyed by resource: { post: { current, previous } }, { member: { ... } }, ...
function resourceOf(body: Record<string, unknown>, event: string) {
  const wrapper = body[event.split('.')[0]];
  const resource = isObject(wrapper) ? wrapper : {};
  return {
    current: isObject(resource.current) ? resource.current : {},
    previous: isObject(resource.previous) ? resource.previous : {},
  };
}

// Every field of the body is untrusted: read through type checks, never assume a shape
export function handleEvent(event: string | null, body: Record<string, unknown>): void {
  if (event === null) {
    const resource = ['post', 'page', 'member', 'tag'].find((key) => isObject(body[key])) ?? 'unknown';
    console.log(`Ghost webhook without an event name (resource: ${resource}); add ?event=<event> to its target URL`);
    return;
  }
  const { current, previous } = resourceOf(body, event);
  switch (event) {
    case 'post.published':
    case 'post.added':
    case 'page.published':
      console.log(`${event}: "${text(current.title)}" ${text(current.url)}`);
      break;
    case 'post.deleted':
    case 'page.deleted':
      // On delete events, current is empty and previous holds the deleted resource
      console.log(`${event}: ${text(previous.id)} "${text(previous.title)}"`);
      break;
    case 'member.added':
    case 'member.edited':
      console.log(`${event}: ${text(current.email)} (${text(current.status)})`);
      break;
    case 'member.deleted':
      console.log(`member.deleted: ${text(previous.email)}`);
      break;
    case 'site.changed':
      // Fires on any content or settings change: a good trigger for static site rebuilds
      console.log('site.changed: rebuild the site');
      break;
    default:
      console.log(`Unhandled Ghost event: ${event}`);
  }
}
