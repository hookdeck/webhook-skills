// Generated with: infisical-webhooks skill
// https://github.com/hookdeck/webhook-skills
import crypto from 'crypto';

// x-infisical-signature: "t=<epoch ms>;<64 lowercase hex chars>"
const SIGNATURE_FORMAT = /^t=(\d+);([0-9a-f]{64})$/;

export interface VerificationResult {
  valid: boolean;
  error?: string;
}

/**
 * Verify an Infisical webhook signature.
 *
 * The hex part is HMAC-SHA256 of the raw request body, keyed with the webhook's secret key
 * (as UTF-8). The `t=` timestamp is NOT part of the signed content.
 */
export function verifyInfisicalSignature(
  rawBody: Buffer,
  signatureHeader: string | null | undefined,
  secret: string
): VerificationResult {
  if (!signatureHeader) return { valid: false, error: 'Missing x-infisical-signature header' };
  // Check the exact format first: digits-only timestamp, 64 lowercase hex characters
  const match = SIGNATURE_FORMAT.exec(signatureHeader);
  if (!match) return { valid: false, error: 'Malformed x-infisical-signature header' };
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('hex'));
  const received = Buffer.from(match[2]);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { valid: false, error: 'Signature mismatch' };
  }
  return { valid: true };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string => (typeof value === 'string' ? value : 'unknown');

// Every field of the body is untrusted: read through type checks, never assume a shape
export function handleEvent(body: Record<string, unknown>): void {
  const event = body.event;
  const project = isObject(body.project) ? body.project : {};
  switch (event) {
    case 'secrets.modified': {
      const path = typeof project.secretPath === 'string' ? ` ${project.secretPath}` : '';
      console.log(`secrets.modified: ${text(project.environment)}${path} changed by ${text(project.changedBy)}`);
      // e.g. trigger a redeploy or refresh cached secrets for that environment/path
      break;
    }
    case 'secrets.rotation-failed':
      console.log(`secrets.rotation-failed: ${text(project.rotationName)} (${text(project.errorMessage)})`);
      break;
    case 'honey-token.triggered': {
      const honeyToken = isObject(body.honeyToken) ? body.honeyToken : {};
      console.log(`honey-token.triggered: ${text(honeyToken.name)} from ${text(honeyToken.sourceIp)}`);
      break;
    }
    case 'secrets.change-request.modified':
    case 'secrets.access-request.modified':
      console.log(`${event}: ${text(body.action)}`);
      break;
    case 'test':
      // Sent by the "Test" button on the webhook in Project Settings > Webhooks
      console.log('Infisical test webhook received');
      break;
    default:
      console.log(`Unhandled Infisical event: ${typeof event === 'string' ? event : '(none)'}`);
  }
}
