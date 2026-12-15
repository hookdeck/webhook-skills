# Generated with: pinwheel-webhooks skill
# https://github.com/hookdeck/webhook-skills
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

# x-pinwheel-signature is "v2=" followed by the hex of a 32-byte digest
SIG_RE = re.compile(r"v2=[0-9a-fA-F]{64}")


def verify_pinwheel_signature(
    raw_body: bytes,
    signature: Optional[str],
    timestamp: Optional[str],
    api_secret: Optional[str],
) -> bool:
    """Verify a Pinwheel webhook signature.

    "v2=" + hex(HMAC-SHA256(API secret, "v2:" + x-timestamp + ":" + raw body))
    """
    if not signature or not timestamp or not api_secret or not SIG_RE.fullmatch(signature):
        return False

    # Build the signed message as bytes; the header value is used exactly as received
    try:
        message = b"".join([b"v2:", timestamp.encode("latin-1"), b":", raw_body])
    except UnicodeEncodeError:
        return False

    expected = hmac.new(api_secret.encode("utf-8"), message, hashlib.sha256).digest()
    # Safe to decode: the format (64 hex characters) was checked above. Compare bytes.
    return hmac.compare_digest(bytes.fromhex(signature[3:]), expected)


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original timestamp.
    x-timestamp is Unix SECONDS."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not re.fullmatch(r"[0-9]+", timestamp):
        return False
    if now is None:
        now = time.time()
    return abs(now - int(timestamp)) <= tolerance_seconds


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("PINWHEEL_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/pinwheel")
async def pinwheel_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("x-pinwheel-signature")
    timestamp = request.headers.get("x-timestamp")

    # Verify the signature before trusting the payload
    if not verify_pinwheel_signature(
        raw_body, signature, timestamp, os.environ.get("PINWHEEL_WEBHOOK_SECRET")
    ):
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    if not is_timestamp_fresh(timestamp, _tolerance()):
        return JSONResponse({"error": "Timestamp outside tolerance"}, status_code=401)

    # Parse only after verification
    try:
        body = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(body, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    event = body.get("event")
    payload = body.get("payload") if isinstance(body.get("payload"), dict) else {}
    account_id = payload.get("account_id")
    # event_id is unique per event: use it to deduplicate (delivery is at least once)
    print(f"Received {event} (event_id {body.get('event_id')}) for account {account_id}")

    # Job events report success, error or pending (a final event follows within 24h)
    outcome = payload.get("outcome")
    if outcome and outcome != "success":
        print(f"Job outcome: {outcome} {payload.get('error_code') or ''}")

    if event == "account.added":
        # Store account_id against your user (end_user_id)
        print(f"Account {account_id} added on {payload.get('platform_name')}")
    elif event == "direct_deposit_switch.added":
        # params.action is full_switch or partial_switch
        action = (payload.get("params") or {}).get("action", "unknown action")
        print(f"Direct deposit switch {outcome} ({action})")
    elif event == "income.added":
        # Next, call Get Income for account_id
        print(f"Income data ready for account {account_id}")
    elif event == "employment.added":
        # Next, call Get Employment for account_id
        print(f"Employment data ready for account {account_id}")
    elif event == "paystubs.added":
        # payload.added / payload.deleted list paystub IDs
        print(f"Paystubs added: {len(payload.get('added') or [])}, deleted: {len(payload.get('deleted') or [])}")
    else:
        print(f"Unhandled event type: {event}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
