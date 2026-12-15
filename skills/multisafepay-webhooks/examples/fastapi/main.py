# Generated with: multisafepay-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import binascii
import hashlib
import hmac
import json
import os
import re
import time
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, Request
from fastapi.responses import PlainTextResponse

load_dotenv()

app = FastAPI()

# The Auth header is standard base64 of "<timestamp>:<128 lowercase hex chars>" (HMAC-SHA512)
BASE64_FORMAT = re.compile(r"[A-Za-z0-9+/]+={0,2}", re.ASCII)
DECODED_FORMAT = re.compile(rb"([0-9]+):([0-9a-f]{128})")


def parse_auth_header(header: str | None) -> tuple[str, str] | None:
    """Decode an Auth header strictly. Returns (timestamp, hex signature) or None."""
    if not header or len(header) > 512 or len(header) % 4 or not BASE64_FORMAT.fullmatch(header):
        return None
    try:
        decoded = base64.b64decode(header, validate=True)
    except (binascii.Error, ValueError):
        return None
    # Re-encode to reject non-canonical base64 (stray bits in the last character)
    if base64.b64encode(decoded).decode("ascii") != header:
        return None
    # Split on the FIRST ':' (the regex anchors one digits-only timestamp before it)
    match = DECODED_FORMAT.fullmatch(decoded)
    if not match:
        return None
    return match.group(1).decode("ascii"), match.group(2).decode("ascii")


def verify_multisafepay_signature(
    raw_body: bytes,
    auth_header: str | None,
    api_key: str,
    max_age_seconds: int = 0,
    now: float | None = None,
) -> bool:
    """Verify a MultiSafepay POST notification.

    signature = hex(HMAC-SHA512(website API key, "<timestamp>:<raw body>")).
    max_age_seconds (optional, 0 = off) rejects old timestamps, like MultiSafepay's SDKs (600 s).
    """
    parsed = parse_auth_header(auth_header)
    if parsed is None:
        return False
    timestamp, signature = parsed
    signed = timestamp.encode("ascii") + b":" + raw_body
    expected = hmac.new(api_key.encode("utf-8"), signed, hashlib.sha512).hexdigest()
    if not hmac.compare_digest(signature.encode("ascii"), expected.encode("ascii")):
        return False
    # The timestamp is signed, so it can be trusted for a freshness check (seconds)
    current = time.time() if now is None else now
    return not (max_age_seconds > 0 and int(timestamp) + max_age_seconds < int(current))


def max_age_from_env() -> int:
    value = os.environ.get("MULTISAFEPAY_MAX_AGE_SECONDS", "")
    return int(value) if re.fullmatch(r"[0-9]+", value, re.ASCII) else 0


def text(value: Any) -> str:
    if isinstance(value, bool):
        return "unknown"
    return str(value) if isinstance(value, (str, int, float)) else "unknown"


def handle_notification(body: dict[str, Any]) -> None:
    """The body is the transaction. Every field is untrusted: read through type checks."""
    status = body.get("status") if isinstance(body.get("status"), str) else "unknown"
    summary = f"order {text(body.get('order_id'))} {text(body.get('amount'))} {text(body.get('currency'))}"
    if status == "completed":
        # Paid: fulfil the order (once, even if the notification arrives again)
        print(f"completed: {summary}")
    elif status in ("initialized", "uncleared"):
        print(f"{status}: {summary} (waiting for the final status)")
    elif status in ("declined", "cancelled", "void", "expired"):
        print(f"{status}: {summary} (not paid)")
    elif status in ("refunded", "partial_refunded"):
        print(f"{status}: {summary}")
    else:
        print(f"Unhandled MultiSafepay status: {status} ({summary})")


# Only POST notifications are signed: set notification_method to POST (GET notifications are not)
@app.post("/webhooks/multisafepay")
async def multisafepay_webhook(request: Request, auth: str | None = Header(default=None)):
    # The website API key (MultiSafepay's SDKs trim it, so stray whitespace doesn't break the HMAC)
    api_key = os.environ.get("MULTISAFEPAY_API_KEY", "").strip()
    if not api_key:
        return PlainTextResponse("Webhook secret not configured", status_code=500)

    # Read the exact bytes BEFORE parsing: the signature covers "<timestamp>:<raw body>"
    raw_body = await request.body()
    if not verify_multisafepay_signature(raw_body, auth, api_key, max_age_from_env()):
        return PlainTextResponse("Invalid signature", status_code=401)

    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        return PlainTextResponse("Invalid JSON", status_code=400)
    if not isinstance(body, dict):
        return PlainTextResponse("Body must be a JSON object", status_code=400)

    # The URL also carries ?transactionid=<order_id>&timestamp=... (unsigned)
    handle_notification(body)

    # Acknowledge with a body of OK, or MultiSafepay resends (3 times, 15 minutes apart)
    return PlainTextResponse("OK", status_code=200)
