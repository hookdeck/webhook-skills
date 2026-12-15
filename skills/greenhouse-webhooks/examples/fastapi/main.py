# Generated with: greenhouse-webhooks skill
# https://github.com/hookdeck/webhook-skills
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

# The Signature header is "sha256 " followed by the 64-character hex digest.
# Match the exact header value: no trimming, no other prefixes.
SIG_RE = re.compile(r"sha256 ([0-9a-fA-F]{64})")


def verify_greenhouse_signature(
    raw_body: bytes, signature_header: Optional[str], secret: Optional[str]
) -> bool:
    """Verify a Greenhouse web hook signature.

    Signature: sha256 <hex(HMAC-SHA256(secret_key, raw body))>
    """
    if not signature_header or not secret:
        return False
    match = SIG_RE.fullmatch(signature_header)
    if not match:
        return False

    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
    # Format is validated above, so fromhex can't fail. Compare bytes, never str.
    return hmac.compare_digest(bytes.fromhex(match.group(1)), expected)


@app.post("/webhooks/greenhouse")
async def greenhouse_webhook(request: Request):
    # Exact bytes: Greenhouse signs the body exactly as sent
    raw_body = await request.body()
    signature = request.headers.get("signature")
    event_id = request.headers.get("greenhouse-event-id")

    # Verify the signature before trusting the payload
    if not verify_greenhouse_signature(
        raw_body, signature, os.environ.get("GREENHOUSE_WEBHOOK_SECRET")
    ):
        print("Greenhouse webhook signature verification failed")
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    # Parse only after verification
    try:
        event = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(event, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    action = event.get("action")
    payload = event.get("payload") if isinstance(event.get("payload"), dict) else {}
    application = payload.get("application") or {}
    candidate = application.get("candidate") or {}
    candidate_name = " ".join(
        n for n in (candidate.get("first_name"), candidate.get("last_name")) if n
    )

    # Greenhouse-Event-ID is unique per delivery: use it to deduplicate retries
    print(f"Received Greenhouse {action} (event {event_id})")

    if action == "new_candidate_application":
        jobs = ", ".join(str(job.get("name")) for job in application.get("jobs") or [])
        print(f"New application {application.get('id')} from {candidate_name} for {jobs}")
    elif action == "candidate_stage_change":
        stage = (application.get("current_stage") or {}).get("name")
        print(f"Application {application.get('id')} ({candidate_name}) moved to {stage}")
    elif action == "hire_candidate":
        starts_at = (application.get("offer") or {}).get("starts_at")
        print(f"{candidate_name} hired on application {application.get('id')}, starts {starts_at}")
    else:
        # The ping sent when a web hook is saved, and every other action
        print(f"Unhandled Greenhouse action: {action}")

    # Greenhouse treats anything other than HTTP 200 as a failure
    return JSONResponse({"received": True}, status_code=200)


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
