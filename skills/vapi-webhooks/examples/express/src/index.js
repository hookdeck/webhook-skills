// Generated with: vapi-webhooks skill
// https://github.com/hookdeck/webhook-skills
require('dotenv').config();
const express = require('express');
const crypto = require('crypto');

// Vapi signs a request only when its server URL has an HMAC credential attached
// (Dashboard > Integrations > Server Configuration). With Vapi's defaults the
// `x-signature` header is a hex HMAC of `{x-timestamp}.{raw body}`, keyed with the
// credential's secret. Set VAPI_WEBHOOK_SECRET to that secret, and the settings
// below to match the credential if you changed them. A signature prefix such as
// `sha256=` isn't handled here: strip it before comparing if you set one.
const SECRET = process.env.VAPI_WEBHOOK_SECRET;
const ALGORITHM = process.env.VAPI_HMAC_ALGORITHM || 'sha256'; // the credential's Algorithm
const PAYLOAD_FORMAT = process.env.VAPI_PAYLOAD_FORMAT || '{timestamp}.{body}'; // its Payload Format
const ENCODING = process.env.VAPI_SIGNATURE_ENCODING || 'hex'; // its Signature Encoding

if (!SECRET) {
  console.warn(
    'VAPI_WEBHOOK_SECRET is not set: every webhook will be rejected with 401. ' +
      "Set it to your Vapi HMAC credential's secret."
  );
}

// message.type values whose JSON reply Vapi uses to steer the live call.
const REQUEST_RESPONSE_TYPES = [
  'assistant-request',
  'tool-calls',
  'transfer-destination-request',
  'knowledge-base-request',
  'handoff-destination-request',
];

// Informational message.type values: any 2xx acknowledges them.
const INFORMATIONAL_TYPES = [
  'status-update',
  'end-of-call-report',
  'hang',
  'conversation-update',
  'transcript',
  'speech-update',
  'model-output',
  'transfer-update',
  'user-interrupted',
  'language-change-detected',
  'phone-call-control',
  'chat.created',
  'chat.deleted',
  'session.created',
  'session.updated',
  'session.deleted',
];

/**
 * Verify a Vapi HMAC credential's signature.
 *
 * @param {string} rawBody - the request body exactly as received
 * @param {Record<string, string|undefined>} headers - lower-cased request headers
 * @param {string|undefined} secret - the HMAC credential's secret
 * @param {{ algorithm?: string, payloadFormat?: string, encoding?: string }} [options]
 * @returns {boolean}
 */
function verifyVapiSignature(rawBody, headers, secret, options = {}) {
  const algorithm = options.algorithm || 'sha256';
  const payloadFormat = options.payloadFormat || '{timestamp}.{body}';
  const encoding = options.encoding || 'hex';
  const signature = headers['x-signature'];
  const timestamp = headers['x-timestamp'];
  if (!secret || !signature) return false;
  if (payloadFormat.includes('{timestamp}') && !timestamp) return false;

  // Fill the template with the x-timestamp header (not message.timestamp) and the raw body.
  const signed = payloadFormat
    .replace('{timestamp}', () => timestamp)
    .replace('{body}', () => rawBody);
  const expected = crypto.createHmac(algorithm, secret).update(signed).digest(encoding);

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const app = express();

// Read the raw body: the signature covers the exact bytes Vapi sent.
// Reports carry the transcript and messages, so allow a larger body.
app.post(
  '/webhooks/vapi',
  express.raw({ type: 'application/json', limit: '5mb' }),
  (req, res) => {
    const rawBody = req.body.toString('utf8');
    const valid = verifyVapiSignature(rawBody, req.headers, SECRET, {
      algorithm: ALGORITHM,
      payloadFormat: PAYLOAD_FORMAT,
      encoding: ENCODING,
    });
    if (!valid) {
      console.error('Vapi webhook signature verification failed');
      return res.status(401).send('Unauthorized');
    }

    // The event type is NESTED at message.type, not a top-level field.
    const message = JSON.parse(rawBody).message || {};
    // A final-transcript subscription can send this variant of `transcript`.
    const type =
      message.type === 'transcript[transcriptType="final"]' ? 'transcript' : message.type;
    const callId = message.call && message.call.id;
    console.log(`Received Vapi message ${type} (call ${callId})`);

    // --- Request/response types: Vapi reads the JSON you return ---

    if (type === 'assistant-request') {
      // Inbound call to a number with no assistant. Vapi allows 7.5 seconds end to end
      // and never retries it. Return { assistantId }, a transient { assistant },
      // { squadId }, { squad }, { destination } or { error }.
      return res.json({ assistantId: process.env.VAPI_ASSISTANT_ID || 'YOUR_ASSISTANT_ID' });
    }

    if (type === 'tool-calls') {
      // Return one result per entry in toolCallList.
      const toolCallList = message.toolCallList || [];
      const results = toolCallList.map((tc) => ({
        name: tc.function && tc.function.name,
        toolCallId: tc.id,
        // Your code: run the tool and return its output as the result.
        result: JSON.stringify({ status: 'ok' }),
      }));
      return res.json({ results });
    }

    if (type === 'transfer-destination-request') {
      // Supply the destination for a transferCall that had none, or { error } to refuse.
      return res.json({
        destination: { type: 'number', number: process.env.VAPI_TRANSFER_NUMBER || '+15551234567' },
        message: { type: 'request-start', message: 'Transferring you now.' },
      });
    }

    if (type === 'knowledge-base-request') {
      // Your code: look up documents for message.messages and return them.
      return res.json({ documents: [] });
    }

    if (type === 'handoff-destination-request') {
      // Name the assistant to hand the call to (assistantId or assistantName).
      return res.json({
        destination: {
          type: 'assistant',
          assistantId: process.env.VAPI_HANDOFF_ASSISTANT_ID || 'YOUR_ASSISTANT_ID',
        },
      });
    }

    // --- Informational types: acknowledge with 200, no body needed ---

    switch (type) {
      case 'status-update':
        console.log('Call status:', message.status);
        break;

      case 'end-of-call-report':
        // Sent once per call by default and not retried, so store it now.
        // Retries (with a backoffPlan) repeat it: skip a call.id you already saved.
        console.log('End of call:', message.endedReason, 'cost:', message.cost);
        // Your code: save the report, keyed on message.call.id.
        break;

      case 'transcript':
        console.log('Transcript:', message.role, message.transcript);
        break;

      case 'hang':
        console.log('Assistant delayed on call', callId);
        break;

      default:
        if (!INFORMATIONAL_TYPES.includes(type)) {
          // New or unhandled type: acknowledge it anyway.
          console.log(`Unhandled Vapi message type: ${type}`);
        }
    }

    res.status(200).send('OK');
  }
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Export app and helpers for testing
module.exports = {
  app,
  verifyVapiSignature,
  REQUEST_RESPONSE_TYPES,
  INFORMATIONAL_TYPES,
};

// Start server only when run directly (not when imported for testing)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook endpoint: POST http://localhost:${PORT}/webhooks/vapi`);
  });
}
