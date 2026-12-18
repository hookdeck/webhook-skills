import hashlib
import hmac
import json
import os
import re
import time

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request


def _as_dict(value):
    """A nested JSON object, or {} when the field is missing or another type."""
    return value if isinstance(value, dict) else {}


load_dotenv()

app = FastAPI()

HEX_DIGEST = re.compile(r"[0-9a-fA-F]{64}")


def verify_ampost_signature(
    raw_body: bytes, signature: str | None, timestamp: str | None, secret: str | None
) -> bool:
    """Ampost signs `<Ampost-Timestamp>.<raw body>` with HMAC-SHA256 (hex), sent as `sha256=<hex>`.

    The key is the whole webhook secret (including whsec_) used as-is. This is NOT
    Standard Webhooks: nothing is base64-decoded.
    """
    if not signature or not timestamp or not secret:
        return False

    digest = signature[len("sha256="):] if signature.startswith("sha256=") else signature
    # Validate length and alphabet before decoding
    if not HEX_DIGEST.fullmatch(digest):
        return False

    # Signed message as bytes: timestamp header (latin-1), ".", raw body bytes
    try:
        signed = b"".join([timestamp.encode("latin-1"), b".", raw_body])
    except UnicodeEncodeError:
        return False
    expected = hmac.new(secret.encode(), signed, hashlib.sha256).digest()
    return hmac.compare_digest(bytes.fromhex(digest.lower()), expected)


def timestamp_within_tolerance(timestamp: str, tolerance_seconds: int) -> bool:
    """Opt-in replay window. Off by default: Hookdeck retries and replays keep the original timestamp."""
    if not tolerance_seconds:
        return True
    if not re.fullmatch(r"[0-9]+", timestamp):
        return False
    return abs(time.time() - int(timestamp)) <= tolerance_seconds


@app.post("/webhooks/ampost")
async def ampost_webhook(
    request: Request,
    ampost_signature: str | None = Header(default=None),
    ampost_timestamp: str | None = Header(default=None),
):
    # Raw bytes: the exact bytes are what was signed
    raw_body = await request.body()

    if not verify_ampost_signature(
        raw_body, ampost_signature, ampost_timestamp, os.getenv("AMPOST_WEBHOOK_SECRET")
    ):
        raise HTTPException(status_code=401, detail="Invalid signature")

    try:
        tolerance = int(os.getenv("AMPOST_WEBHOOK_TOLERANCE_SECONDS") or 0)
    except ValueError:
        tolerance = 0
    if not timestamp_within_tolerance(ampost_timestamp, tolerance):
        raise HTTPException(status_code=401, detail="Timestamp outside tolerance")

    # Parse only after verification
    try:
        payload = json.loads(raw_body)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Invalid JSON")

    # Ampost-Event-Id equals payload["id"] and stays the same on retries and redeliveries:
    # store it and skip ids you have already handled.
    event_type = payload.get("type")
    data = _as_dict(payload.get("data"))
    post = _as_dict(data.get("post"))
    platform_post = _as_dict(data.get("platformPost"))
    account = _as_dict(data.get("account"))

    if event_type in ("post.published", "post.partial", "post.failed"):
        print(f"Post {post.get('id')} finished: {event_type} ({post.get('status')})")
    elif event_type == "post.platform.published":
        print(f"Post {post.get('id')} live on {platform_post.get('platform')}: {platform_post.get('publishedUrl')}")
    elif event_type == "post.platform.failed":
        error = _as_dict(platform_post.get("error"))
        print(f"Post {post.get('id')} failed on {platform_post.get('platform')}: {error.get('code')}")
    elif event_type in ("account.needs_reconnect", "account.disconnected"):
        print(f"Account {account.get('platform')} {account.get('username')}: {event_type}")
    elif event_type == "webhook.test":
        print("Ampost test event received")
    else:
        print(f"Unhandled event: {event_type}")

    return {"received": True}
