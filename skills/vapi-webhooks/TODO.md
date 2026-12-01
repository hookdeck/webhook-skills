# TODO - Known Issues and Improvements

*Last updated: 2026-12-01*

These items were identified while authoring and revising the skill from Vapi's
documentation. They are acceptable for merge; contributions to close them are
welcome.

## Revised 2026-12-01

- [x] **HMAC is now the primary path.** Vapi documents the HMAC credential's
  defaults (end-of-call report page, "Verify requests", and the OpenAPI
  `HMACAuthenticationPlan`): `x-signature` = hex HMAC of
  `{x-timestamp}.{raw body}`, `x-timestamp` in Unix milliseconds, no prefix, the
  secret used as-is, and the algorithm required (the dashboard shows SHA256). The
  examples verify that by default and take the algorithm, payload format and
  encoding from env. Bearer Token and OAuth stay documented in
  `references/verification.md`.
- [x] Added `handoff-destination-request`, which the server-events delivery table
  lists as needing a `destination` reply.
- [x] Removed self-computed known-answer vectors; the tests compute signatures
  themselves.
- [x] Corrected: Vapi doesn't retry by default (`backoffPlan` is API-only), the
  default timeout is 20 seconds, and an opt-in static IP range exists.

## Verified against live deliveries (2026-08-12)

- [x] HMAC construction confirmed by recomputing digests of real Vapi sandbox
  deliveries (SHA-256, hex, secret used as-is) for both `{body}` and
  `{timestamp}.{body}`, with the timestamp taken from the `x-timestamp` header,
  not `message.timestamp`. This matches what Vapi now documents.

## Still open (not yet observed live)

- [ ] **Request/response payload shapes.** The response types are authored from
  docs; the live test call errored before invoking a tool, so the `toolCallList`
  entry shape and the reply bodies are not yet delivery-confirmed.
- [ ] **`signaturePrefix`.** The examples don't strip a configured prefix such as
  `sha256=`.
- [ ] **Example tests not run in this revision** (dependencies weren't installed
  in the authoring environment); the verify functions were checked standalone.

## Notes for reviewers

- The event type is nested at **`message.type`**. A Vapi CLI tutorial page shows a
  flatter shape with a top-level `type` and names like `call-started`; that is
  example output, **not** the wire format.
- A final-transcript subscription can send `message.type` as
  `transcript[transcriptType="final"]` (server-events page and the
  `ServerMessageTranscript` schema); the handlers treat it as `transcript`.
