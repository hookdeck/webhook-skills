# TODO - Known Issues and Improvements

*Last updated: 2026-12-31*

These items were identified during automated review but are acceptable for merge.
Contributions to address these items are welcome.

## Issues

### Minor

- [ ] **skills/zumpo-webhooks/SKILL.md**: Manual JS verifier (SKILL.md line 49 and references/verification.md line 104) signs the raw x-zumpo-timestamp header string, while @zumpo/sdk signs `${Number(header)}`. Equivalent for the canonical integer strings Zumpo sends, but diverges from the SDK for non-canonical forms (e.g. '0123', '1.7e9'); the Python manual verifier already mirrors the SDK via str(int(...)).
  - Suggested fix: Use `${ts}.${rawBody}` (the parsed integer) in the HMAC update in both places, matching the SDK and the Python snippet.
- [ ] **skills/zumpo-webhooks/references/verification.md**: Python manual-verification comment claims \d matches non-ASCII digits 'which int() accepts but .encode("ascii") rejects'. The code encodes str(ts), which is always ASCII, so that failure cannot happen. The stricter [0-9] regex is fine; the stated reason is wrong.
  - Suggested fix: Reword to: '[0-9], not \d: reject non-ASCII digits outright rather than normalising them' (or drop the comment).

## Suggestions

- [ ] Once @zumpo/sdk exports constructTypedWebhookEvent (the docs already mention it), switch the Next.js example's typing to it and remove the 0.4.0 caveat in verification.md.

