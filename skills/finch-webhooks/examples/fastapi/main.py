# Generated with: finch-webhooks skill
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

# Each Finch-Signature entry is "v1," + the 44-character padded base64 of a 32-byte digest
SIG_RE = re.compile(r"[A-Za-z0-9+/]{43}=")


def decode_finch_secret(secret: Optional[str]) -> Optional[bytes]:
    """Decode the Finch webhook secret into the HMAC key bytes.

    The secret is base64; an optional whsec_ prefix is stripped first.
    Returns None when the secret is missing or not valid base64.
    """
    if not secret:
        return None
    encoded = secret[len("whsec_"):] if secret.startswith("whsec_") else secret
    if not encoded:
        return None
    try:
        return base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        return None


def verify_finch_signature(
    raw_body: bytes,
    event_id: Optional[str],
    timestamp: Optional[str],
    signature_header: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify a Finch webhook signature.

    base64(HMAC-SHA256(base64decode(secret), "<Finch-Event-Id>.<Finch-Timestamp>.<raw body>")).
    Finch-Signature is a space-separated list of "<version>,<base64>" entries (several during
    a secret rotation); the webhook is valid if any v1 entry matches.
    """
    if not event_id or not timestamp or not signature_header:
        return False
    key = decode_finch_secret(secret)
    if not key:
        return False

    # Header values exactly as received (Starlette decodes header bytes as latin-1)
    try:
        signed_content = b"".join(
            [event_id.encode("latin-1"), b".", timestamp.encode("latin-1"), b".", raw_body]
        )
    except UnicodeEncodeError:
        return False
    expected = base64.b64encode(hmac.new(key, signed_content, hashlib.sha256).digest())

    for entry in signature_header.split(" "):
        version, sep, signature = entry.partition(",")
        if not sep or version != "v1":
            continue  # skip other versions
        if not SIG_RE.fullmatch(signature):
            continue  # validate format before comparing
        # Compare bytes, never str
        if hmac.compare_digest(signature.encode("ascii"), expected):
            return True
    return False


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original Finch-Timestamp.
    The timestamp is Unix SECONDS."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not re.fullmatch(r"[0-9]+", timestamp):
        return False
    if now is None:
        now = time.time()
    return abs(now - int(timestamp)) <= tolerance_seconds


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("FINCH_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/finch")
async def finch_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    event_id = request.headers.get("finch-event-id")
    timestamp = request.headers.get("finch-timestamp")
    signature_header = request.headers.get("finch-signature")

    # Verify the signature before trusting the payload
    if not verify_finch_signature(
        raw_body, event_id, timestamp, signature_header, os.environ.get("FINCH_WEBHOOK_SECRET")
    ):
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

    # Finch can deliver the same event more than once: dedupe on Finch-Event-Id
    event_type = event.get("event_type")
    data = event.get("data") or {}
    print(f"Received {event_type} ({event_id}) for connection {event.get('connection_id')}")

    resource = event_type.split(".")[0] if isinstance(event_type, str) else ""

    if event_type == "account.updated":
        # data.status: pending, processing, connected, reauth, error_permissions, ...
        print(f"Connection status is now {data.get('status')}")
        if data.get("status") == "reauth":
            pass  # Prompt the employer to re-authenticate through Finch Connect
    elif event_type in (
        "job.initial_data_sync_org.succeeded",
        "job.initial_data_sync_payroll.succeeded",
    ):
        # Initial sync is done: start reading the org or payroll endpoints
        print(f"Initial data sync finished (job {data.get('job_id')})")
    elif resource == "job" and event_type.endswith(".completed"):
        # job.data_sync_all.completed, job.benefit_enroll.completed, ...
        # Fires on success AND failure: fetch the job to see its outcome
        print(f"Job {data.get('job_id')} completed; check {data.get('job_url')}")
    elif resource in ("directory", "employment", "individual"):
        # {resource}.created / .updated / .deleted for one individual
        print(f"{event_type}: re-fetch individual {data.get('individual_id')}")
    elif resource in ("payment", "pay_statement"):
        # payment.* carries payment_id + pay_date; pay_statement.* carries payment_id + individual_id
        print(f"{event_type}: re-fetch payment {data.get('payment_id')}")
    elif event_type == "company.updated":
        print("Company data changed; re-fetch /employer/company")
    else:
        # `test` (dashboard test webhook) and anything new
        print(f"Unhandled event type: {event_type}")

    # Respond quickly; do heavy work asynchronously
    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
