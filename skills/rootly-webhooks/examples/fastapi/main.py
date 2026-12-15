# Generated with: rootly-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
import time
from typing import List, Optional, Tuple

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

TIMESTAMP_RE = re.compile(r"[0-9]+")
SIG_RE = re.compile(r"[0-9a-fA-F]{64}")  # hex of a 32-byte HMAC-SHA256 digest


def parse_rootly_signature(header: Optional[str]) -> Optional[Tuple[str, List[str]]]:
    """Parse an X-Rootly-Signature header: "t=<unix seconds>,v1=<hex>".

    Returns (timestamp, [signatures]) or None when missing or malformed.
    """
    if not header:
        return None

    timestamp = None
    signatures: List[str] = []
    for part in header.split(","):
        key, sep, value = part.partition("=")
        if not sep:
            continue
        if key == "t":
            if timestamp is not None:
                return None  # more than one timestamp
            timestamp = value
        elif key == "v1":
            signatures.append(value)

    if timestamp is None or not TIMESTAMP_RE.fullmatch(timestamp) or not signatures:
        return None
    return timestamp, signatures


def verify_rootly_signature(raw_body: bytes, header: Optional[str], secret: Optional[str]) -> bool:
    """Verify a Rootly webhook signature.

    hex(HMAC-SHA256(signing_secret, t + raw body)), with NO separator
    between the timestamp and the body.
    """
    if not secret:
        return False
    parsed = parse_rootly_signature(header)
    if parsed is None:
        return False
    timestamp, signatures = parsed

    expected = hmac.new(
        secret.encode("utf-8"), timestamp.encode("utf-8") + raw_body, hashlib.sha256
    ).digest()

    # Validate the format before decoding, then compare bytes in constant time
    for sig in signatures:
        if SIG_RE.fullmatch(sig) and hmac.compare_digest(bytes.fromhex(sig), expected):
            return True
    return False


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original timestamp.
    The timestamp is Unix SECONDS."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not TIMESTAMP_RE.fullmatch(timestamp):
        return False
    if now is None:
        now = time.time()
    return abs(now - int(timestamp)) <= tolerance_seconds


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("ROOTLY_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/rootly")
async def rootly_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    header = request.headers.get("x-rootly-signature")

    # Verify the signature before trusting the payload
    if not verify_rootly_signature(raw_body, header, os.environ.get("ROOTLY_WEBHOOK_SECRET")):
        print("Rootly webhook signature verification failed")
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    timestamp, _ = parse_rootly_signature(header)
    if not is_timestamp_fresh(timestamp, _tolerance()):
        print("Rootly webhook timestamp outside tolerance")
        return JSONResponse({"error": "Timestamp outside tolerance"}, status_code=401)

    # Parse only after verification
    try:
        payload = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(payload, dict) or not isinstance(payload.get("event"), dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    # Envelope: { event: { id, type, issued_at }, data: { ... } }
    # Use event.id to deduplicate retries (Rootly resends the same payload).
    event = payload["event"]
    event_type = event.get("type")
    data = payload.get("data") or {}
    print(f"Received Rootly {event_type} (event {event.get('id')})")

    if event_type == "incident.created":
        print(f"Incident created: {data.get('title')} ({data.get('id')}) status={data.get('status')}")
    elif event_type == "incident.updated":
        print(f"Incident updated: {data.get('title')} ({data.get('id')}) status={data.get('status')}")
    elif event_type == "incident.mitigated":
        print(f"Incident mitigated: {data.get('title')} ({data.get('id')})")
    elif event_type == "incident.resolved":
        print(f"Incident resolved: {data.get('title')} ({data.get('id')})")
    elif event_type == "alert.created":
        print(f"Alert created: {data.get('summary')} ({data.get('id')}) source={data.get('source')}")
    else:
        # incident.cancelled, alert.updated, pulse.created, genius_workflow_run.*, ...
        print(f"Unhandled Rootly event type: {event_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
