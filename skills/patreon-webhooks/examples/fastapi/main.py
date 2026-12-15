# Generated with: patreon-webhooks skill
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

# X-Patreon-Signature is the hex of a 16-byte HMAC-MD5 digest: 32 hex characters
SIG_RE = re.compile(r"[0-9a-fA-F]{32}")


def verify_patreon_signature(
    raw_body: bytes, signature: Optional[str], secret: Optional[str]
) -> bool:
    """Verify a Patreon webhook signature.

    hex(HMAC-MD5(webhook secret, raw body)). MD5, not SHA-256. Nothing else is signed.
    """
    # Validate the format before decoding
    if not signature or not secret or not SIG_RE.fullmatch(signature):
        return False

    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.md5).digest()
    # Constant-time compare on bytes (both 16 bytes here)
    return hmac.compare_digest(bytes.fromhex(signature), expected)


@app.post("/webhooks/patreon")
async def patreon_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("x-patreon-signature")
    event_type = request.headers.get("x-patreon-event")

    # Verify the signature before trusting the payload (or the event header)
    if not verify_patreon_signature(
        raw_body, signature, os.environ.get("PATREON_WEBHOOK_SECRET")
    ):
        print("Webhook signature verification failed")
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    # Parse only after verification
    try:
        payload = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(payload, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    # JSON:API document: the changed resource is in `data`, related ones in `included`
    resource = payload.get("data") or {}
    if not isinstance(resource, dict):
        resource = {}
    attributes = resource.get("attributes") or {}
    if not isinstance(attributes, dict):
        attributes = {}
    print(f"Received {event_type} for {resource.get('type')} {resource.get('id')}")

    # The event name is only in the X-Patreon-Event header
    if event_type == "members:pledge:create":
        # New paid pledge: grant access for the entitled tiers
        print(
            f"New pledge: {attributes.get('currently_entitled_amount_cents')} cents, "
            f"status {attributes.get('patron_status')}"
        )
    elif event_type == "members:pledge:update":
        # Upgrade or downgrade: re-check relationships.currently_entitled_tiers
        print(f"Pledge changed: now {attributes.get('currently_entitled_amount_cents')} cents")
    elif event_type == "members:pledge:delete":
        # Pledge deleted: schedule access removal
        print(f"Pledge deleted for member {resource.get('id')}")
    elif event_type == "members:update":
        # Includes charge events: sync patron_status and last_charge_status
        print(
            f"Member updated: {attributes.get('patron_status')}, "
            f"last charge {attributes.get('last_charge_status')}"
        )
    elif event_type == "posts:publish":
        print(f"Post published: {attributes.get('title')} {attributes.get('url')}")
    else:
        # members:create, members:delete, posts:update, posts:delete and anything new
        print(f"Unhandled event type: {event_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
