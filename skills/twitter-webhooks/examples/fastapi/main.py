# Generated with: twitter-webhooks skill
# https://github.com/hookdeck/webhook-skills

import base64
import hashlib
import hmac
import json
import os

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, PlainTextResponse

load_dotenv()

app = FastAPI()

OAUTH2_HEADER = "x-twitter-webhooks-signature-oauth2"
LEGACY_HEADER = "x-twitter-webhooks-signature"

# Keys that sit beside the activity key in an Account Activity API (AAA) payload.
AAA_NON_ACTIVITY_KEYS = {"for_user_id", "user_has_blocked", "is_blocked_by", "users", "apps"}


def build_signature(message: bytes, secret: str) -> str:
    """``sha256=`` + base64(HMAC-SHA256(secret, message)).

    The same primitive produces the CRC ``response_token`` (message = crc_token)
    and both signature headers (message = raw body).
    """
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    return "sha256=" + base64.b64encode(digest).decode("utf-8")


def verify_twitter_signature(
    raw_body: bytes,
    headers,
    client_secret: str | None,
    consumer_secret: str | None = None,
) -> bool:
    """Verify an X webhook POST.

    X-Twitter-Webhooks-Signature-OAuth2 is keyed with the OAuth 2.0 client secret
    (recommended); X-Twitter-Webhooks-Signature with the OAuth 1.0 consumer secret
    (legacy). An app may receive either or both, so accept a match on any header
    you hold the secret for.
    """
    checks = [
        (headers.get(OAUTH2_HEADER), client_secret),
        (headers.get(LEGACY_HEADER), consumer_secret),
    ]
    return any(
        signature and secret and hmac.compare_digest(build_signature(raw_body, secret), signature)
        for signature, secret in checks
    )


def event_type_of(payload: dict) -> str | None:
    """``data.event_type`` on X Activity API (XAA) payloads, or the activity key
    (``tweet_create_events``, ``user_event``, ...) on AAA payloads."""
    data = payload.get("data")
    if isinstance(data, dict) and isinstance(data.get("event_type"), str):
        return data["event_type"]
    return next((key for key in payload if key not in AAA_NON_ACTIVITY_KEYS), None)


# CRC (Challenge-Response Check): X sends GET ?crc_token=... when the webhook is
# created, on PUT /2/webhooks/:id and periodically. A wrong answer marks the
# webhook invalid and stops delivery.
@app.get("/webhooks/twitter")
async def twitter_crc(request: Request):
    crc_token = request.query_params.get("crc_token")
    # Use the OAuth 2.0 client secret when the app has one, as X recommends.
    secret = os.environ.get("TWITTER_CLIENT_SECRET") or os.environ.get("TWITTER_CONSUMER_SECRET")

    if not crc_token:
        return PlainTextResponse("Missing crc_token", status_code=400)
    if not secret:
        return PlainTextResponse("Server misconfigured: set TWITTER_CLIENT_SECRET", status_code=500)

    return JSONResponse({"response_token": build_signature(crc_token.encode("utf-8"), secret)})


# Event deliveries: verify against the raw body, before parsing.
@app.post("/webhooks/twitter")
async def twitter_webhook(request: Request):
    raw_body = await request.body()

    if not verify_twitter_signature(
        raw_body,
        request.headers,
        os.environ.get("TWITTER_CLIENT_SECRET"),
        os.environ.get("TWITTER_CONSUMER_SECRET"),
    ):
        print("X signature verification failed")
        return PlainTextResponse("Invalid signature", status_code=401)

    try:
        payload = json.loads(raw_body)
    except json.JSONDecodeError:
        return PlainTextResponse("Invalid JSON", status_code=400)

    event_type = event_type_of(payload)

    # X Activity API events
    if event_type in ("post.create", "post.mention.create", "post.reply.create"):
        print(f"{event_type} {payload['data']['event_uuid']}: post {payload['data']['payload'].get('id')}")
        # Your code: handle the Post in data.payload
    elif event_type in ("like.create", "follow.follow", "follow.unfollow"):
        print(f"{event_type} for filter {payload['data'].get('filter')}")
        # Your code: update likes or followers
    elif event_type in ("dm.received", "dm.sent"):
        print(f"{event_type} {payload['data']['event_uuid']}")
        # Your code: handle the direct message in data.payload
    elif event_type == "oauth.revoke":
        print(f"oauth.revoke for user {payload['data']['payload'].get('user_id')}")
        # Your code: remove the revoked user's state
    # Account Activity API payloads (end of life February 28, 2027)
    elif event_type in ("tweet_create_events", "favorite_events", "follow_events", "direct_message_events"):
        print(f"{event_type} for {payload.get('for_user_id')}: {len(payload[event_type])} item(s)")
        # Your code: handle each object in the array; follow_events items carry type follow or unfollow
    elif event_type == "user_event":
        print("user_event: authorization revoked")
        # Your code: remove the revoked user's state
    else:
        print(f"Unhandled X event: {event_type}")

    # Acknowledge within 10 seconds. X can deliver an event more than once, so
    # process idempotently.
    return PlainTextResponse("OK", status_code=200)


@app.get("/health")
async def health():
    return {"status": "ok"}
