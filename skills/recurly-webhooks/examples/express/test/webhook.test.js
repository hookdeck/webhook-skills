const request = require('supertest');
const crypto = require('crypto');

// Set test environment variables before importing app
process.env.RECURLY_WEBHOOK_SECRET = 'test_endpoint_secret';

const app = require('../src/index');

/**
 * Generate a valid Recurly signature header for testing.
 *
 * Mirrors Recurly's algorithm: HMAC-SHA256 over `${timestamp}.${rawBody}`,
 * hex-encoded. The header is "<timestamp>,<signature>".
 */
function generateRecurlySignature(payload, secret, timestamp = '1659641851000') {
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${payload}`)
    .digest('hex');
  return `${timestamp},${signature}`;
}

describe('Recurly Webhook Endpoint', () => {
  const webhookSecret = process.env.RECURLY_WEBHOOK_SECRET;

  // Recurly's documented "New subscription" JSON example.
  const newSubscriptionPayload = JSON.stringify({
    id: 'ra8foq26o2dt',
    object_type: 'subscription',
    site_id: 'qc326l1hl8k9',
    event_type: 'created',
    event_time: '2022-07-26T22:01:56Z',
    uuid: '63ab531e1d5b1d47eaf1ef44eeb853c3',
  });

  describe('POST /webhooks/recurly', () => {
    it('should return 400 for missing signature', async () => {
      const response = await request(app)
        .post('/webhooks/recurly')
        .set('Content-Type', 'application/json')
        .send(newSubscriptionPayload);

      expect(response.status).toBe(400);
      expect(response.text).toContain('Missing recurly-signature');
    });

    it('should return 400 for invalid signature', async () => {
      const response = await request(app)
        .post('/webhooks/recurly')
        .set('Content-Type', 'application/json')
        .set('recurly-signature', '1659641851000,deadbeef')
        .send(newSubscriptionPayload);

      expect(response.status).toBe(400);
      expect(response.text).toContain('Invalid signature');
    });

    it('should return 400 for a tampered payload', async () => {
      // Sign the original body, then send a modified one
      const signature = generateRecurlySignature(newSubscriptionPayload, webhookSecret);
      const tampered = newSubscriptionPayload.replace('"created"', '"canceled"');

      const response = await request(app)
        .post('/webhooks/recurly')
        .set('Content-Type', 'application/json')
        .set('recurly-signature', signature)
        .send(tampered);

      expect(response.status).toBe(400);
    });

    it('should return 200 for a valid signature', async () => {
      const signature = generateRecurlySignature(newSubscriptionPayload, webhookSecret);

      const response = await request(app)
        .post('/webhooks/recurly')
        .set('Content-Type', 'application/json')
        .set('recurly-signature', signature)
        .send(newSubscriptionPayload);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ received: true });
    });

    it('should accept any one of multiple signatures (key rotation)', async () => {
      const timestamp = '1659641851000';
      const valid = crypto
        .createHmac('sha256', webhookSecret)
        .update(`${timestamp}.${newSubscriptionPayload}`)
        .digest('hex');
      // Header carries an old (expiring) signature and the current valid one
      const header = `${timestamp},0000000000000000000000000000000000000000000000000000000000000000,${valid}`;

      const response = await request(app)
        .post('/webhooks/recurly')
        .set('Content-Type', 'application/json')
        .set('recurly-signature', header)
        .send(newSubscriptionPayload);

      expect(response.status).toBe(200);
    });

    it('should handle different notification types', async () => {
      const events = [
        ['subscription', 'created'],
        ['subscription', 'updated'],
        ['subscription', 'canceled'],
        ['subscription', 'expired'],
        ['subscription', 'renewed'],
        ['payment', 'succeeded'],
        ['payment', 'failed'],
        ['gift_card', 'purchased'],
      ];

      for (const [objectType, eventType] of events) {
        const body = JSON.stringify({
          id: 'ra8foq26o2dt',
          object_type: objectType,
          site_id: 'qc326l1hl8k9',
          event_type: eventType,
          event_time: '2022-07-26T22:01:56Z',
          uuid: '63ab531e1d5b1d47eaf1ef44eeb853c3',
        });
        const signature = generateRecurlySignature(body, webhookSecret);

        const response = await request(app)
          .post('/webhooks/recurly')
          .set('Content-Type', 'application/json')
          .set('recurly-signature', signature)
          .send(body);

        expect(response.status).toBe(200);
      }
    });
  });

  describe('GET /health', () => {
    it('should return health status', async () => {
      const response = await request(app).get('/health');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
    });
  });
});
