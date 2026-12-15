# Generated with: scalr-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
import time
from email.utils import parsedate_to_datetime
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# X-Signature is the lowercase hex HMAC-SHA256 digest: exactly 64 characters
SIG_RE = re.compile(r"[0-9a-f]{64}")

# RFC 7231 IMF-fixdate, the form Scalr sends: "Tue, 14 Nov 2023 22:13:20 GMT"
DATE_RE = re.compile(
    r"(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [0-9]{2} "
    r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4} "
    r"[0-9]{2}:[0-9]{2}:[0-9]{2} GMT"
)


def verify_scalr_signature(
    raw_body: bytes,
    signature: Optional[str],
    date: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify a Scalr webhook signature.

    hex(HMAC-SHA256(secret_key, raw body + Date header)), with the raw body
    FIRST and the Date header value appended directly after it (no separator).
    """
    if not signature or not date or not secret or not SIG_RE.fullmatch(signature):
        return False

    try:
        # Header values arrive latin-1 decoded; this recovers the exact bytes sent
        message = raw_body + date.encode("latin-1")
    except UnicodeEncodeError:
        return False

    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    # Compare bytes, never str. Both are 64 ASCII characters here.
    return hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii"))


def is_date_fresh(
    date: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original Date header."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not DATE_RE.fullmatch(date):
        return False
    try:
        sent = parsedate_to_datetime(date).timestamp()
    except (TypeError, ValueError):
        return False
    if now is None:
        now = time.time()
    return abs(now - sent) <= tolerance_seconds


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("SCALR_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/scalr")
async def scalr_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("x-signature")
    date = request.headers.get("date")

    # Verify the signature before trusting the payload
    if not verify_scalr_signature(
        raw_body, signature, date, os.environ.get("SCALR_WEBHOOK_SECRET")
    ):
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    if not is_date_fresh(date, _tolerance()):
        return JSONResponse({"error": "Date outside tolerance"}, status_code=401)

    # Parse only after verification
    try:
        event = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(event, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    event_name = event.get("event-name")
    run = event.get("run") or {}
    workspace = event.get("workspace") or {}
    print(f"Received {event_name} for run {run.get('id')} in workspace {workspace.get('name')}")

    if event_name == "run:completed":
        # The run finished successfully (run.status is e.g. "applied")
        print(f"Run {run.get('id')} completed with status {run.get('status')}")
    elif event_name == "run:errored":
        # The run stopped: an error in the code, a cancellation or a policy failure
        print(f"Run {run.get('id')} errored with status {run.get('status')}: {run.get('url')}")
    elif event_name == "run:needs_attention":
        # Someone must approve the plan or override a policy
        print(f"Run {run.get('id')} needs attention: {run.get('url')}")
    else:
        print(f"Unhandled event: {event_name}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
