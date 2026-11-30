// Generated with: polar-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config();
const express = require('express');
// @polar-sh/sdk 1.x: import from the API version your endpoint uses (2026-10 here).
const { webhooks } = require('@polar-sh/sdk/2026-10');

const app = express();

// Polar webhook endpoint - must use the raw body for signature verification.
// Polar follows the Standard Webhooks spec: HMAC-SHA256 over
// `{webhook-id}.{webhook-timestamp}.{body}`, sent via the webhook-id,
// webhook-timestamp, and webhook-signature headers.
app.post(
  '/webhooks/polar',
  express.raw({ type: '*/*' }),
  async (req, res) => {
    let event;
    try {
      // validateEvent verifies the signature AND parses the payload in one call.
      // Pass the raw body (Buffer), the request headers, and the endpoint's
      // whsec_ secret as-is. SDK 1.x tries both of Polar's signing keys: Standard
      // Webhooks (secrets generated on or after 8 September 2026) and Polar's
      // original scheme (older secrets).
      event = await webhooks.validateEvent(
        req.body,
        req.headers,
        process.env.POLAR_WEBHOOK_SECRET
      );
    } catch (err) {
      if (err instanceof webhooks.PolarWebhookVerificationError) {
        // Signature check failed -> the request is not from Polar. Reject it.
        console.error('Webhook signature verification failed:', err.message);
        return res.status(400).send('Invalid signature');
      }
      // Signature was valid, but the payload isn't JSON or its event type is
      // newer than this SDK version. The event IS authentic, so acknowledge it
      // with a 2xx — returning an error would make Polar retry and, after 10
      // consecutive failed events, disable the endpoint.
      console.warn('Received a valid webhook the SDK could not parse:', err.message);
      return res.status(202).send('Accepted');
    }

    // Handle the event based on its type. `event.data` is the resource itself
    // (an Order, Subscription, Customer, etc.).
    switch (event.type) {
      case 'checkout.updated':
        console.log('Checkout updated:', event.data.id);
        // Your code: track conversion, react to a confirmed checkout
        break;

      case 'order.created':
        console.log('Order created:', event.data.id);
        // Your code: record the order (check event.data.billing_reason)
        break;

      case 'order.paid':
        console.log('Order paid:', event.data.id);
        // Your code: fulfill the purchase, grant access, send a receipt
        break;

      case 'order.refunded':
        console.log('Order refunded:', event.data.id);
        // Your code: reverse fulfillment, update accounting
        break;

      case 'subscription.created':
        console.log('Subscription created:', event.data.id);
        // Your code: provision access, send a welcome email
        break;

      case 'subscription.canceled':
        console.log('Subscription canceled (cancels at period end):', event.data.id);
        // Your code: schedule retention, mark pending cancellation
        break;

      case 'subscription.revoked':
        console.log('Subscription revoked:', event.data.id);
        // Your code: revoke access to paid features
        break;

      case 'customer.state_changed':
        console.log('Customer state changed:', event.data.id);
        // Your code: sync entitlements from the customer state
        break;

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    // Respond fast (Polar times out at 10s) to acknowledge receipt.
    res.json({ received: true });
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app for testing
module.exports = app;

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/polar`);
  });
}
