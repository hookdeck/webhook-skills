# Generated with: personio-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
import time
from datetime import datetime, timezone
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# Each signature entry is the lowercase hex of a 32-byte HMAC-SHA256 digest
HEX64 = re.compile(r"[0-9a-f]{64}")

# X-Personio-Webhook-Timestamp: ISO-8601 UTC, seconds precision, `Z` suffix
ISO_UTC = re.compile(r"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?Z")


def verify_personio_signature(
    raw_body: bytes,
    signature_header: Optional[str],
    timestamp: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify a Personio webhook signature.

    Each entry of X-Personio-Webhook-Signature (comma-separated; two during a
    secret rotation) is hex(HMAC-SHA256(secret, f"{timestamp}.{raw_body}")).
    The request is authentic if ANY entry matches. The secret is the HMAC key
    verbatim (UTF-8, no decoding).
    """
    if not signature_header or not timestamp or not secret:
        return False

    # Build the signed message as bytes: timestamp + b"." + raw body.
    # Starlette decodes headers as latin-1, so this recovers the exact bytes.
    try:
        message = b"".join([timestamp.encode("latin-1"), b".", raw_body])
    except UnicodeEncodeError:
        return False

    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest().encode("ascii")

    for entry in signature_header.split(","):
        # Validate the format before comparing; malformed entries never match
        if HEX64.fullmatch(entry) and hmac.compare_digest(entry.encode("ascii"), expected):
            return True
    return False


def is_timestamp_fresh(
    timestamp: Optional[str], tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original timestamp."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    match = ISO_UTC.fullmatch(timestamp or "")
    if not match:
        return False
    try:
        sent_at = datetime.strptime(match.group(1), "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return False
    if now is None:
        now = time.time()
    return abs(now - sent_at.timestamp()) <= tolerance_seconds


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("PERSONIO_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/personio")
async def personio_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature_header = request.headers.get("x-personio-webhook-signature")
    timestamp = request.headers.get("x-personio-webhook-timestamp")

    # Verify the signature before trusting the payload
    if not verify_personio_signature(
        raw_body, signature_header, timestamp, os.environ.get("PERSONIO_WEBHOOK_SECRET")
    ):
        print("Webhook signature verification failed")
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    if not is_timestamp_fresh(timestamp, _tolerance()):
        print("Webhook timestamp outside tolerance")
        return JSONResponse({"error": "Timestamp outside tolerance"}, status_code=401)

    # Parse only after verification
    try:
        event = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(event, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    event_name = event.get("event_name")
    payload = event.get("payload") if isinstance(event.get("payload"), dict) else {}
    person = payload.get("person") if isinstance(payload.get("person"), dict) else {}
    employment = payload.get("employment") if isinstance(payload.get("employment"), dict) else {}
    print(f"Received {event_name} for company {event.get('company_id')} at {event.get('occurred_at')}")

    # Payloads are thin (IDs only): fetch the full record from the Personio API.
    # Respond within 3 seconds; move slow work to a queue.
    if event_name == "person.created":
        print(f"Person created: {person.get('id')}")
    elif event_name == "person.updated":
        print(f"Person updated: {person.get('id')}")
    elif event_name == "employment.created":
        print(f"Employment created for person {employment.get('person_id')}")
    elif event_name == "employment.updated":
        print(f"Employment updated for person {employment.get('person_id')}")
    elif event_name == "ping":
        # Sent by POST /v2/webhooks/{id}/ping
        print("Ping received")
    else:
        # person.deleted, employment.*, absence-period.*, attendance-period.*,
        # document.* and anything new
        print(f"Unhandled event type: {event_name}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
