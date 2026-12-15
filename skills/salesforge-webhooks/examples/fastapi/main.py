# Generated with: salesforge-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
import time
from typing import Dict, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# v1 is the lowercase hex HMAC-SHA256 digest (64 characters)
SIG_RE = re.compile(r"[0-9a-f]{64}")
# t is a Unix timestamp in seconds
TIMESTAMP_RE = re.compile(r"[0-9]+")


def parse_signature_header(header: str) -> Dict[str, List[str]]:
    """Parse `t=<unix seconds>,v1=<hex>`: split on ',', then each part on its first '='.
    Values are kept exactly as received (no trimming or re-formatting)."""
    parsed: Dict[str, List[str]] = {"t": [], "v1": []}
    for part in header.split(","):
        key, sep, value = part.partition("=")
        if sep and key in parsed:
            parsed[key].append(value)
    return parsed


def verify_salesforge_signature(
    raw_body: bytes,
    signature_header: Optional[str],
    event_id: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify a Salesforge webhook signature.

    v1 = hex(HMAC-SHA256(key = whole signingSecret incl. whsec_ prefix,
                         msg = event_id + "." + t + "." + raw body))
    """
    if not signature_header or not event_id or not secret:
        return False

    parsed = parse_signature_header(signature_header)
    if len(parsed["t"]) != 1 or not TIMESTAMP_RE.fullmatch(parsed["t"][0]):
        return False
    timestamp = parsed["t"][0]
    # Check the format before comparing anything
    candidates = [sig for sig in parsed["v1"] if SIG_RE.fullmatch(sig)]
    if not candidates:
        return False

    # Build the signed message as bytes; header values are used exactly as received
    try:
        message = b"".join([event_id.encode("latin-1"), b".", timestamp.encode("latin-1"), b".", raw_body])
    except UnicodeEncodeError:
        return False

    # The key is the whole secret string as UTF-8 (do NOT strip or decode whsec_)
    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest().encode("ascii")
    # Compare bytes, never str. Both are 64 ASCII characters here.
    return any(hmac.compare_digest(sig.encode("ascii"), expected) for sig in candidates)


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original timestamp.
    The timestamp is Unix SECONDS."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not TIMESTAMP_RE.fullmatch(timestamp or ""):
        return False
    if now is None:
        now = time.time()
    return abs(now - int(timestamp)) <= tolerance_seconds


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("SALESFORGE_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/salesforge")
async def salesforge_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature_header = request.headers.get("x-salesforgeai-webhook-signature")
    event_id = request.headers.get("x-salesforgeai-webhook-event-id")

    # Verify the signature before trusting the payload
    if not verify_salesforge_signature(
        raw_body, signature_header, event_id, os.environ.get("SALESFORGE_WEBHOOK_SECRET")
    ):
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    timestamp = parse_signature_header(signature_header)["t"][0]
    if not is_timestamp_fresh(timestamp, _tolerance()):
        return JSONResponse({"error": "Timestamp outside tolerance"}, status_code=401)

    # Parse only after verification
    try:
        event = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(event, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    # Each webhook subscribes to one event type; the body names it in webhookInfo.type.
    # The event ID header is the deduplication key.
    webhook_info = event.get("webhookInfo")
    event_type = webhook_info.get("type") if isinstance(webhook_info, dict) else None
    print(f"Received Salesforge {event_type} (event {event_id})")

    if event_type == "email_sent":
        # A sequence email was sent to a contact
        print("Email sent")
    elif event_type in ("email_replied", "lead_replied"):
        # A contact replied (lead_replied supersedes email_replied on multichannel sequences)
        print("Lead replied")
    elif event_type == "email_bounced":
        # The email bounced: stop contacting this address
        print("Email bounced")
    elif event_type == "contact_unsubscribed":
        # The contact unsubscribed: suppress them in your systems too
        print("Contact unsubscribed")
    else:
        # email_opened, link_clicked, label_changed, meeting_booked, linkedin_* and anything new
        print(f"Unhandled event type: {event_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
