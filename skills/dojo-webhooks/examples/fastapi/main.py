# Generated with: dojo-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request

load_dotenv()

app = FastAPI()

# "sha256=" then the 32 digest bytes as uppercase hex pairs joined by "-" (e.g. sha256=4B-49-F8-...)
SIGNATURE_FORMAT = re.compile(r"sha256=[0-9A-F]{2}(?:-[0-9A-F]{2}){31}", re.ASCII)

TERMINAL_EVENTS = {
    "terminal_session.created",
    "terminal_session.status_updated",
    "terminal_session.signature_verification_required",
    "terminal_session.notification",
}


def verify_dojo_signature(raw_body: bytes, signature_header: str | None, secret: str) -> bool:
    """Verify a Dojo webhook signature.

    Dojo sends ``dojo-signature: sha256=XX-XX-...``, the HMAC-SHA256 of the raw request body bytes
    keyed with the webhook secret's value (UTF-8), written as uppercase hex byte pairs joined by
    dashes.
    """
    # Validate the exact format first; fullmatch also rejects a trailing newline
    if not signature_header or not SIGNATURE_FORMAT.fullmatch(signature_header):
        return False
    digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
    expected = "sha256=" + "-".join(f"{byte:02X}" for byte in digest)
    return hmac.compare_digest(signature_header.encode("ascii"), expected.encode("ascii"))


async def verified_body(
    request: Request,
    dojo_signature: str | None = Header(default=None),  # Dojo sends "Dojo-Signature"
) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    secret = os.environ.get("DOJO_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(status_code=500, detail="Webhook secret not configured")
    # Read the exact bytes BEFORE parsing: the signature covers the raw body only
    raw_body = await request.body()
    if not verify_dojo_signature(raw_body, dojo_signature, secret):
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def text(value: Any) -> str:
    return value if isinstance(value, str) else "unknown"


def handle_event(event: dict[str, Any]) -> None:
    """Every field is untrusted: read through type checks, never assume a shape."""
    event_type = text(event.get("event"))
    data = event.get("data") if isinstance(event.get("data"), dict) else {}
    if event_type in ("payment_intent.created", "payment_intent.status_updated"):
        print(
            f"{event_type}: payment intent {text(data.get('paymentIntentId'))} "
            f"is {text(data.get('paymentStatus'))}"
        )
    elif event_type == "payment_intent.send-receipt":  # Note the hyphen
        print(f"{event_type}: send a receipt for {text(data.get('paymentIntentId'))}")
    elif event_type in TERMINAL_EVENTS:
        # Delivered in order per terminalSessionId
        print(
            f"{event_type}: terminal session {text(data.get('terminalSessionId'))} "
            f"state {text(data.get('state'))}"
        )
    else:
        print(f"Unhandled Dojo event: {event_type}")


@app.post("/webhooks/dojo")
async def dojo_webhook(raw_body: bytes = Depends(verified_body)):
    try:
        event = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(event, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    # Dojo retries non-2xx responses up to 12 times: dedupe on the event id
    print(f"Dojo event {text(event.get('id'))}")
    handle_event(event)

    return {"received": True}
