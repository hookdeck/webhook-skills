# Generated with: zocdoc-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import binascii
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

# One webhook-signature entry: "v<version>:<44-char padded base64 of a 32-byte digest>"
ENTRY_RE = re.compile(r"v[0-9]+:([A-Za-z0-9+/]{43}=)")
BASE64_RE = re.compile(r"[A-Za-z0-9+/]+={0,2}")


def decode_zocdoc_key(raw_key: Optional[str]) -> Optional[bytes]:
    """Decode the shared key from the Zocdoc API team.

    The HMAC key is the BASE64-DECODED key, not its text. Leading/trailing
    whitespace (e.g. a trailing newline from a pasted key) is trimmed first;
    after that, only canonical standard base64 is accepted (no stray characters
    or non-zero padding bits). Returns None if the key is missing or not
    canonical base64.
    """
    shared_key = raw_key.strip() if isinstance(raw_key, str) else ""
    if not shared_key or not BASE64_RE.fullmatch(shared_key):
        return None
    unpadded = shared_key.rstrip("=")
    try:
        key = base64.b64decode(unpadded + "=" * (-len(unpadded) % 4), validate=True)
    except (binascii.Error, ValueError):
        return None
    if not key or base64.b64encode(key).decode().rstrip("=") != unpadded:
        return None
    return key


def verify_zocdoc_signature(
    raw_body: bytes,
    signature_header: Optional[str],
    timestamp: Optional[str],
    key: Optional[bytes],
) -> bool:
    """Verify a Zocdoc webhook signature.

    webhook-signature is "v1:<base64>;v2:<base64>" (entries separated by semicolons).
    Each entry is base64(HMAC-SHA256(base64-decoded key, "<webhook-timestamp>.<raw body>")).
    The request is valid if any well-formed entry matches.
    """
    if not signature_header or not timestamp or not key:
        return False

    try:
        # Signed message as bytes: exact timestamp header, '.', raw body
        message = timestamp.encode("latin-1") + b"." + raw_body
    except UnicodeEncodeError:
        return False

    expected = base64.b64encode(hmac.new(key, message, hashlib.sha256).digest())

    matched = False
    for entry in signature_header.split(";"):
        m = ENTRY_RE.fullmatch(entry)
        if not m:
            continue  # ignore malformed entries
        # Compare bytes, never str. Both are 44 ASCII characters here.
        if hmac.compare_digest(m.group(1).encode("ascii"), expected):
            matched = True
    return matched


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original timestamp.
    webhook-timestamp is Unix SECONDS."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not re.fullmatch(r"[0-9]+", timestamp):
        return False
    if now is None:
        now = time.time()
    return abs(now - int(timestamp)) <= tolerance_seconds


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("ZOCDOC_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/zocdoc")
async def zocdoc_webhook(request: Request):
    key = decode_zocdoc_key(os.environ.get("ZOCDOC_WEBHOOK_SECRET"))
    if key is None:
        print(
            "ZOCDOC_WEBHOOK_SECRET is missing or not canonical base64 "
            "(for a sandbox key, generate one with `openssl rand -base64 32`)"
        )
        return JSONResponse({"error": "Webhook secret not configured"}, status_code=500)

    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("webhook-signature")
    timestamp = request.headers.get("webhook-timestamp")

    # Verify the signature before trusting the payload
    if not verify_zocdoc_signature(raw_body, signature, timestamp, key):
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

    # Zocdoc times out after 5 seconds: acknowledge fast, do slow work asynchronously.
    # Retries can redeliver a notification, so processing must be idempotent.
    event_type = event.get("event_type")
    if event_type == "appointment_updated":
        appt = (event.get("data") or {}).get("appointment_data") or {}
        # appointment_update_type: updated | cancelled | created
        paths = [a.get("attribute_path") for a in appt.get("changed_attributes") or []]
        print(f"Appointment {appt.get('appointment_id')} {appt.get('appointment_update_type')} {paths}")
    elif event_type in ("insurance_plans_updated", "insurance_carriers_updated"):
        # changed_entities has insurance_plan_id or insurance_carrier_id per entry.
        # Re-fetch what you use (Get Insurance Plan); dedup on the entity id.
        ids = [
            e.get("insurance_plan_id") or e.get("insurance_carrier_id")
            for e in event.get("changed_entities") or []
        ]
        print(f"{event_type} ({event.get('event_id')}): {ids}")
    else:
        print(f"Unhandled event type: {event_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
