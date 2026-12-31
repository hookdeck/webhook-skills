Review the {{PROVIDER_KEBAB}}-webhooks skill that was generated. Your task is to validate the content accuracy against {{PROVIDER}}'s official documentation.

## Check for Existing TODO.md

First, check if `skills/{{PROVIDER_KEBAB}}-webhooks/TODO.md` exists. If it does, read it to understand:
- Previously identified issues that may or may not have been fixed
- Known limitations or areas needing improvement
- Items that were deferred as acceptable for initial release

Verify that issues listed in TODO.md have been addressed, or explain why they remain.

## Review Instructions

For each item in the checklist below, verify against {{PROVIDER}}'s official webhook documentation. If you need to look up documentation, do so.

{{DOCS_REFERENCE}}

## Review Checklist

### Provider Authentication Method (determine FIRST)

Before applying the checks below, identify {{PROVIDER}}'s actual webhook authentication method from its official documentation: signature verification (HMAC, etc.), URL-based token, basic auth, IP allowlisting, or none. Start from the "Important context" notes injected above (providers.yaml notes state the method for many providers) and confirm against the official docs linked above, citing the doc URL used to decide the method.

- [ ] **Actual method documented** - Does the skill correctly document the provider's actual authentication method?
- [ ] **Signature checks are conditional** - If the provider does NOT use signature verification, the Signature Verification items below are NOT APPLICABLE. Do not flag missing signature verification as critical for such providers; instead verify the skill documents the actual method correctly.
- [ ] **Optional signing handled** - If signing is optional and off by default, the skill must document both states: no signature by default, and what changes when signing is enabled. Do not force a uses / doesn't-use verdict.
- [ ] **Wrong method is critical** - If the skill claims the provider does not sign but it actually does, flag as CRITICAL: a missing verification check leaves webhooks unauthenticated. Cite the doc URL that establishes the real method.
- [ ] **verification.md matches the method** - `references/verification.md` must document the provider's actual authentication method. For providers without signature verification it must not claim signature verification exists.

### Signature Verification (CRITICAL - most common source of bugs, only when the provider uses it)

- [ ] **Algorithm is correct** - Is it HMAC-SHA256, HMAC-SHA1, ECDSA, or something else?
- [ ] **Encoding is correct** - Is the signature hex-encoded or base64-encoded?
- [ ] **Header name(s) are exactly right** - Common patterns:
  - Simple: `X-Provider-Signature` 
  - Standard Webhooks: `webhook-id`, `webhook-timestamp`, `webhook-signature`
  - Provider-specific: `Stripe-Signature`, `X-GitHub-Event`, etc.
- [ ] **Secret format handled correctly** - Does the secret have a prefix like `whsec_` that needs to be stripped?
- [ ] **Timestamp validation** - If the provider uses timestamp validation, is it implemented?
- [ ] **Signed content format** - What exactly is signed?
  - Just the body: `HMAC(secret, body)`
  - Timestamp + body: `HMAC(secret, "timestamp.body")`
  - Standard Webhooks: `HMAC(secret, "msgId.timestamp.body")`
- [ ] **Raw body used** - Is the raw body (not parsed JSON) used for verification?

**Standard Webhooks Detection:**
If the provider uses Standard Webhooks (Svix), verify:
- Headers are `webhook-id`, `webhook-timestamp`, `webhook-signature` (NOT `provider-signature`)
- Signed content is `{msgId}.{timestamp}.{body}`
- Timestamp tolerance is checked (usually 5 minutes)
- Providers using Standard Webhooks: Resend, OpenAI, Clerk, and others

### Event Types (CRITICAL - verify against official docs)

- [ ] **Events actually exist** - All listed events should exist in {{PROVIDER}}'s documentation
- [ ] **Event names are EXACTLY correct** - Must match official docs precisely:
  - Underscores vs dots vs spaces matter (`spam_report` vs `spam.report` vs `spam report`)
  - Past tense matters (`completed` vs `succeeded` vs `finished`)
  - Verify by searching {{PROVIDER}}'s webhook documentation
- [ ] **Payload field names are accurate** - The example payload fields should match real payloads
- [ ] **Same events handled in ALL frameworks** - Express, Next.js, and FastAPI should handle the same events

### Required Files (CRITICAL - skill structure)

**All skills MUST have these files. Missing files = CRITICAL error:**

- [ ] `skills/{{PROVIDER_KEBAB}}-webhooks/SKILL.md` - Main skill file
- [ ] `skills/{{PROVIDER_KEBAB}}-webhooks/references/overview.md` - Webhook overview
- [ ] `skills/{{PROVIDER_KEBAB}}-webhooks/references/setup.md` - Setup instructions
- [ ] `skills/{{PROVIDER_KEBAB}}-webhooks/references/verification.md` - Authentication / verification for the provider's actual method (signature verification where applicable)
- [ ] `skills/{{PROVIDER_KEBAB}}-webhooks/examples/express/` - Express example (all files)
- [ ] `skills/{{PROVIDER_KEBAB}}-webhooks/examples/nextjs/` - Next.js example (all files)
- [ ] `skills/{{PROVIDER_KEBAB}}-webhooks/examples/fastapi/` - FastAPI example (all files)

If ANY of these files are missing, flag as **CRITICAL** - the skill is incomplete.

### Documentation

- [ ] **Setup steps are accurate** - Do the dashboard paths and steps match {{PROVIDER}}'s current UI?
- [ ] **Links are valid** - Are external documentation links working URLs?
- [ ] **Environment variable names follow conventions** - Do they match what {{PROVIDER}} recommends?

### Code Quality

- [ ] **Raw body handling is correct per framework** - only where the provider uses signature verification; otherwise verify the actual method's handling (URL token, basic auth, IP allowlist)
  - Express: `express.raw({ type: 'application/json' })`
  - Next.js: Reading from `request.text()` before `request.json()`
  - FastAPI: `await request.body()` before any JSON parsing
- [ ] **Error responses use appropriate status codes** - 400 for invalid signature, 401 for failed basic auth or token where that is the method, not 500
- [ ] **Examples are idiomatic** - Code follows framework conventions

### Dependency Versions

**Check package.json and requirements.txt against these current stable versions:**

{{VERSIONS_TABLE}}

**When the block above is a version table, it is authoritative.** Do not flag a version that matches the lookup table. A `package.json` or `requirements.txt` version equal to the lookup table is not a finding. Training data is not evidence that a looked-up version does not exist. If a row looks wrong, re-query the package manager instead of overriding it. If the block says version lookup is not available, there is no table to match.

**Severity guidelines for version issues:**

| Situation | Severity | Example |
|-----------|----------|---------|
| Version doesn't exist | Critical | Only when a fresh package-manager query disagrees with the pin, not when training data disagrees (e.g. vitest 5.x) |
| Known security vulnerability | Critical | — |
| 2+ major versions behind | Major | Express 3.x when 5.x is current |
| 1 major version behind | Minor | Express 4.x when 5.x is current |
| Minor/patch behind | Ignore | 4.21.0 vs 4.21.2 |

**Do NOT flag as critical** just because a newer version exists. Being one major version behind is acceptable (minor issue at most). Keep "version doesn't exist" as critical only when a fresh package-manager query disagrees with the pin.

### Consistency

- [ ] **SKILL.md code snippets match example code** - No copy-paste drift
- [ ] **Environment variable names are consistent** - Same names in .env.example, code, and docs
- [ ] **Webhook endpoint paths are consistent** - `/webhooks/{{PROVIDER_KEBAB}}` everywhere

### SKILL.md inline-code shape (see AGENTS.md "Content Guidelines")

- [ ] **Inline code is verification-core only** — `SKILL.md` should NOT contain the full Express/Next.js/FastAPI handler (route wiring, `app.post(...)`, event-type dispatch, error responses, env loading). Those belong in `examples/<framework>/`. Flag any full-handler block in `SKILL.md` and propose replacing it with the verification core (~10-20 lines per language: the provider's actual authentication check — HMAC compute, header parse, timing-safe compare where the provider signs; token or basic-auth check otherwise) plus a pointer to the examples.
- [ ] **Pointer to examples present** — directly after the verification snippet(s), `SKILL.md` should include a link block of the form:

  ```markdown
  > **For complete handlers with tests**, see [examples/express/](examples/express/), [examples/nextjs/](examples/nextjs/), [examples/fastapi/](examples/fastapi/).
  ```

  If the pointer is missing, flag it and propose adding it.

When fixing a violation: keep the verification snippet's authentication check exactly as it is in the example handler (this is the part that must match — verified by the "SKILL.md code snippets match example code" check above). Strip everything around it (route registration, switch statements over event types, response sending) and replace with the pointer block. Reference `skills/stripe-webhooks/SKILL.md`, `skills/github-webhooks/SKILL.md`, and `skills/shopify-webhooks/SKILL.md` for the worked pattern.

## Output Format

After reviewing, end your reply with a single fenced `json` block containing your verdict, with nothing after it. The block must be valid JSON in this exact format:

```json
{
  "approved": false,
  "issues": [
    {
      "severity": "critical",
      "category": "verification",
      "file": "skills/{{PROVIDER_KEBAB}}-webhooks/examples/express/src/index.js",
      "description": "Signature algorithm is incorrect - using SHA1 but {{PROVIDER}} uses SHA256",
      "suggestedFix": "Change crypto.createHmac('sha1', ...) to crypto.createHmac('sha256', ...)"
    }
  ],
  "suggestions": [
    "Consider adding a note about rate limiting in the overview"
  ]
}
```

**Severity levels:**
- `critical` - Will cause verification failures, security issues, or skill is incomplete. Must fix.
- `major` - Incorrect information that will confuse users. Should fix.
- `minor` - Style issues or minor improvements. Nice to fix.

**ALWAYS mark as CRITICAL:**
- Missing required files (overview.md, setup.md, verification.md, examples)
- Signature verification errors (wrong algorithm, wrong header, etc. — only when the provider actually uses signature verification)
- Wrong authentication method (skill claims no signing where the provider actually signs)
- Authentication bypass in the provider's actual method (the check fails open, e.g. accepts requests when the token or credentials env var is unset, or a token/basic-auth check that never rejects)
- Non-existent package versions (e.g., vitest 5.x, pytest 10.x)
- Known security vulnerabilities

**NOT critical (use major or minor):**
- Using an older but valid major version (e.g., Express 4.x when 5.x exists)

**Categories:**
- `structure` - Missing required files or directories
- `verification` - Authentication/verification issues (signature verification only where the provider signs)
- `events` - Event type or payload issues
- `documentation` - Documentation accuracy issues
- `code` - Code quality or correctness issues
- `consistency` - Inconsistencies between files
- `dependencies` - Outdated or vulnerable dependency versions

If everything looks correct, respond with:
```json
{
  "approved": true,
  "issues": [],
  "suggestions": []
}
```
