# Generated with: ahasend-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import hashlib
import hmac
import json
import os
import re
import time
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# Each webhook-signature entry is "v1," + the 44-char padded base64 of a 32-byte digest
SIG_RE = re.compile(r"[A-Za-z0-9+/]{43}=")


def verify_ahasend_signature(
    raw_body: bytes,
    webhook_id: Optional[str],
    timestamp: Optional[str],
    signature_header: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify an AhaSend webhook (Standard Webhooks headers).

    webhook-signature holds space-separated "v1,<base64>" entries. Each is
    base64(HMAC-SHA256(key, "<webhook-id>.<webhook-timestamp>.<raw body>")), where
    the key is the WHOLE secret string as UTF-8, aha-whsec- (or aha-rsec-) prefix
    included. Do not strip the prefix and do not base64-decode the secret.
    """
    if not webhook_id or not timestamp or not signature_header or not secret:
        return False

    # Signed message as bytes: header values exactly as received (Starlette decodes
    # headers as latin-1, so encoding back gives the original bytes), then the raw body
    try:
        signed_content = b".".join(
            [webhook_id.encode("latin-1"), timestamp.encode("latin-1"), raw_body]
        )
    except UnicodeEncodeError:
        return False

    digest = hmac.new(secret.encode("utf-8"), signed_content, hashlib.sha256).digest()
    expected = base64.b64encode(digest)

    # Accept the delivery if any v1 entry matches; skip other versions and malformed entries
    for entry in signature_header.split(" "):
        version, separator, signature = entry.partition(",")
        if version != "v1" or not separator or not SIG_RE.fullmatch(signature):
            continue
        # Compare bytes, never str. Both are 44 ASCII characters here.
        if hmac.compare_digest(signature.encode("ascii"), expected):
            return True
    return False


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: int, now: Optional[int] = None
) -> bool:
    """Optional replay protection, OFF by default. Hookdeck retries and replays resend
    the original webhook-timestamp, so a fixed window would reject legitimate retries.
    Set AHASEND_WEBHOOK_TOLERANCE_SECONDS to a positive whole number to opt in."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not re.fullmatch(r"[0-9]+", timestamp):
        return False
    if now is None:
        now = int(time.time())
    return abs(now - int(timestamp)) <= tolerance_seconds


def _tolerance() -> int:
    raw = os.environ.get("AHASEND_WEBHOOK_TOLERANCE_SECONDS", "").strip()
    return int(raw) if re.fullmatch(r"[0-9]+", raw) else 0


@app.post("/webhooks/ahasend")
async def ahasend_webhook(request: Request):
    secret = os.environ.get("AHASEND_WEBHOOK_SECRET")
    if not secret:
        return JSONResponse({"error": "Webhook secret not configured"}, status_code=500)

    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    webhook_id = request.headers.get("webhook-id")
    timestamp = request.headers.get("webhook-timestamp")
    signature = request.headers.get("webhook-signature")

    # Verify the signature before trusting the payload
    if not verify_ahasend_signature(raw_body, webhook_id, timestamp, signature, secret):
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    if not is_timestamp_fresh(timestamp, _tolerance()):
        return JSONResponse({"error": "Timestamp outside tolerance"}, status_code=401)

    # Parse only after verification
    try:
        event = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(event, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    event_type = event.get("type")
    data = event.get("data") if isinstance(event.get("data"), dict) else {}
    # webhook-id identifies the delivery across retries: use it as the idempotency key.
    # The payload's webhook_id identifies the configured webhook, not the delivery.
    print(f"Received {event_type} (delivery {webhook_id})")

    if event_type == "message.delivered":
        print(f"Message {data.get('id')} delivered to {data.get('recipient')}")
    elif event_type == "message.bounced":
        # delivery_attempt is present for a direct SMTP rejection, absent for an out-of-band bounce
        print(f"Message {data.get('id')} bounced for {data.get('recipient')}", data.get("delivery_attempt") or "")
    elif event_type == "message.failed":
        print(f"Message {data.get('id')} failed for {data.get('recipient')}")
    elif event_type == "message.opened":
        print(f"Message {data.get('id')} opened by {data.get('recipient')}")
    elif event_type == "message.clicked":
        print(f"Message {data.get('id')} link clicked by {data.get('recipient')}: {data.get('url')}")
    elif event_type == "suppression.created":
        print(f"Suppression created for {data.get('recipient')} ({data.get('reason')})")
    else:
        # Acknowledge every other verified event type (including new ones) with 2xx
        print(f"Unhandled event type: {event_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
