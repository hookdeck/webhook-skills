# Setting Up zerohash Webhooks

## Prerequisites

- A zerohash platform with a relationship manager or platform Slack channel
- An HTTPS URL for CERT and another for PROD

## zerohash configures webhooks for you

There's no dashboard or API for webhook subscriptions:

1. Send zerohash your CERT and PROD URLs, through the platform Slack channel or
   your relationship manager, with the payload types you want.
2. zerohash configures them within 2 business days.
3. Agree the security method and get the key (below).

You can ask for up to 5 endpoints per platform. Each enabled endpoint gets
every opted-in payload type, with identical bodies and headers; there's no
per-endpoint filtering.

## Choose a security method

One method applies per platform, and every endpoint uses the same credentials.
The method is set by zerohash, not through the API.

| Method | What you hold |
|--------|---------------|
| RSA (the default) | The `zh-public-key` from your zerohash representative. It is **not** the public key of an API key. CERT and PROD sign with different keys. |
| Shared Secret (HMAC) | A secret zerohash configures for your platform on request |
| OAuth 2.0 Client Credentials | Your identity provider issues zerohash a `client_id`; zerohash sends `Authorization: Bearer <token>` and no payload signature |
| OAuth 2.0 with RSA | Both of the above |

```bash
ZEROHASH_RSA_PUBLIC_KEY="-----BEGIN RSA PUBLIC KEY-----..."   # RSA
ZEROHASH_WEBHOOK_SECRET=your_zerohash_shared_secret            # Shared Secret
```

To change the method on an existing integration, contact your zerohash
representative.

## Webhook signing is not REST API auth

zerohash's REST API authentication is a separate scheme. Webhook signatures
use the `x-zh-hook-*` headers over the raw body plus timestamp (see
[verification.md](verification.md)); don't reuse API auth code.

## Source IP allowlisting

zerohash's Webhook Security page lists these egress addresses:

- `18.189.25.175/32`
- `3.18.218.32/32`
- `3.22.145.85/32`

The OAuth 2.0 guide tells you to confirm the ranges for each environment with
your zerohash contact. Signature verification is still the control that proves
a request came from zerohash.

## CERT and PROD

Use separate URLs and keys for each environment, so test traffic never touches
production data.
