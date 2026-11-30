# Supabase Webhooks - Express Example

Receives both Supabase webhook surfaces with the correct security model for each:

| Route | Surface | How it's authenticated |
|-------|---------|------------------------|
| `POST /webhooks/supabase` | Database Webhooks (`INSERT` / `UPDATE` / `DELETE`) | **No signature exists.** Constant-time compare of a shared secret you configure in the trigger's headers JSON |
| `POST /webhooks/supabase/auth-hook` | Auth Hooks (`send_email`, `send_sms`, `custom_access_token`, `before_user_created`, `mfa_verification_attempt`, `password_verification_attempt`) | Standard Webhooks HMAC-SHA256 via the `standardwebhooks` package |

## Prerequisites

- Node.js 18+
- A Supabase project
- For Auth Hooks: the hook secret from **Authentication → Hooks** (starts with `v1,whsec_`)
- For Database Webhooks: a shared secret you generate yourself (`openssl rand -base64 32`)

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Fill in `.env`:
   - `SUPABASE_AUTH_HOOK_SECRET` — paste the Supabase-issued value **including** the `v1,whsec_` prefix
   - `SUPABASE_WEBHOOK_SECRET` — the secret you generated for Database Webhooks

## Run

```bash
npm start
```

Server runs on http://localhost:3000

## Test

```bash
npm test
```

The tests generate real signatures with Supabase's exact algorithm —
`base64(HMAC_SHA256(base64_decode(secret_after_v1_whsec_), "{webhook-id}.{webhook-timestamp}.{raw_body}"))` —
and include a case asserting that signing with the *undecoded* base64 string is
rejected, since that is the most common implementation bug.

## Receive real webhooks locally

Forward Database Webhooks with the Hookdeck CLI:

```bash
npx hookdeck-cli listen 3000 supabase --path /webhooks/supabase
```

Use the printed URL as the Database Webhook URL in **Integrations → Webhooks**.

Auth Hooks can't go through a tunnel, because Supabase Auth needs your
handler's JSON reply and a tunnel answers the request itself. With a local
Supabase stack, set the hook's `uri` in `supabase/config.toml` to
`http://host.docker.internal:3000/webhooks/supabase/auth-hook`; in a hosted
project, use your deployed endpoint in **Authentication → Hooks**.

## Send a Database Webhook from Supabase

In the SQL editor, create the trigger (note the shared secret in the headers —
this is the only authentication this surface has):

```sql
create trigger "orders_webhook"
after insert or update or delete on "public"."orders"
for each row execute function "supabase_functions"."http_request"(
  'https://your-tunnel-url/webhooks/supabase',
  'POST',
  '{"Content-Type":"application/json","Authorization":"Bearer YOUR_SHARED_SECRET"}',
  '{}',
  '1000'
);
```

Then write to the table and check delivery history:

```sql
insert into public.orders (status) values ('paid');
select * from net._http_response order by created desc limit 5;
```

## Notes

- Both routes use `express.raw()`. The Auth Hook signature covers the **exact
  raw body bytes** — parsing and re-serialising the JSON breaks verification.
- Auth Hooks are **request/response**: the auth flow blocks on your reply and the
  JSON you return changes what Supabase does. The whole invocation has a
  **5-second budget including up to three retries** (on 429/503) at a two-second
  backoff, so keep the handler fast.
- Database Webhooks are fire-and-forget via `pg_net` with the trigger's
  `timeout_ms`. Supabase documents **no retry policy and no delivery id**, so
  make your handler idempotent by deduping on a primary key inside `record`.
- Supabase documents **no source-IP allowlist and no `user-agent` value** for
  either surface — don't build either into your receiver.
