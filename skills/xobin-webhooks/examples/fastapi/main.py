# Generated with: xobin-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import hashlib
import hmac
import json
import os
import re
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# x-xobin-signature is the 43-character unpadded base64url of a 32-byte digest
SIG_RE = re.compile(r"[A-Za-z0-9_-]{43}")


def verify_xobin_signature(
    raw_body: bytes, signature: Optional[str], secret: Optional[str]
) -> bool:
    """Verify a Xobin webhook signature.

    x-xobin-signature = base64url(HMAC-SHA256(secret, raw body)), no padding.
    The secret is the custom webhook secret, or the company API key if none
    was set, used as UTF-8 bytes.
    """
    if not signature or not secret or not SIG_RE.fullmatch(signature):
        return False

    digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
    expected = base64.urlsafe_b64encode(digest).rstrip(b"=")
    # Compare bytes, never str. Both are 43 ASCII characters here.
    return hmac.compare_digest(expected, signature.encode("ascii"))


@app.post("/webhooks/xobin")
async def xobin_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("x-xobin-signature")

    # Verify the signature before trusting the payload
    if not verify_xobin_signature(raw_body, signature, os.environ.get("XOBIN_WEBHOOK_SECRET")):
        print("Webhook signature verification failed")
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    # Parse only after verification
    try:
        payload = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(payload, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    # The event name is in the body's `event` field and the x-xobin-event header
    event_type = payload.get("event") or request.headers.get("x-xobin-event")
    company_id = request.headers.get("x-company-id")

    if event_type == "tracks.applicant.completed":
        applicant = payload.get("applicant") or {}
        track = payload.get("track") or {}
        stage = payload.get("stage") or {}
        print(
            f"Applicant {applicant.get('application_id')} completed track {track.get('id')} "
            f"(stage {stage.get('name')}, source {payload.get('source')}, "
            f"event {payload.get('event_id')}, company {company_id})"
        )
        # e.g. create the candidate in your ATS, using event_id for idempotency
    elif event_type in ("assessments.create", "assessments.updates"):
        data = payload.get("data") or {}
        print(f"{event_type}: assessment {data.get('assessment_id')} ({data.get('status')})")
    else:
        # Other events, and workflow payloads without an `event` field
        print(f"Unhandled Xobin event: {event_type or 'unknown'}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
