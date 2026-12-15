# Generated with: anchor-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import hashlib
import hmac
import json
import os
import re
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# Standard base64 of the 40-character hex digest: 54 characters plus "=="
SIGNATURE_FORMAT = re.compile(r"[A-Za-z0-9+/]{54}==", re.ASCII)

ACCOUNT_EVENTS = {"account.opened", "account.closed", "account.frozen", "account.unfrozen"}
INCOMING_EVENTS = {
    "payin.received",
    "payment.received",
    "payment.settled",
    "nip.inbound.received",
    "nip.inbound.completed",
    "nip.incomingTransfer.received",
}
TRANSFER_EVENTS = {
    "nip.transfer.initiated",
    "nip.transfer.successful",
    "nip.transfer.failed",
    "nip.transfer.reversed",
    "book.transfer.initiated",
    "book.transfer.successful",
    "book.transfer.failed",
}


def verify_anchor_signature(raw_body: bytes, signature_header: str | None, token: str) -> bool:
    """Verify an Anchor webhook signature.

    Anchor sends ``x-anchor-signature``: base64 of the lowercase HEX TEXT of the HMAC-SHA1 of the
    raw request body bytes, keyed with the webhook's token (UTF-8). Not base64 of the raw digest.
    """
    # Validate the exact format first; fullmatch also rejects a trailing newline
    if not signature_header or not SIGNATURE_FORMAT.fullmatch(signature_header):
        return False
    hex_digest = hmac.new(token.encode("utf-8"), raw_body, hashlib.sha1).hexdigest()
    expected = base64.b64encode(hex_digest.encode("ascii"))
    return hmac.compare_digest(signature_header.encode("ascii"), expected)


async def verified_body(
    request: Request,
    x_anchor_signature: str | None = Header(default=None),
) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    token = os.environ.get("ANCHOR_WEBHOOK_SECRET")
    if not token:
        raise HTTPException(status_code=500, detail="Webhook secret not configured")
    # Read the exact bytes BEFORE parsing: the signature covers the raw body only
    raw_body = await request.body()
    if not verify_anchor_signature(raw_body, x_anchor_signature, token):
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def describe_relationships(data: dict[str, Any]) -> str:
    """JSON:API references to the related resources, e.g. "payIn=PayIn:1731..."."""
    relationships = data.get("relationships")
    if not isinstance(relationships, dict):
        return ""
    refs = []
    for name, rel in relationships.items():
        ref = rel.get("data") if isinstance(rel, dict) else None
        if isinstance(ref, dict) and isinstance(ref.get("type"), str) and isinstance(ref.get("id"), str):
            refs.append(f"{name}={ref['type']}:{ref['id']}")
    return f" ({', '.join(refs)})" if refs else ""


def handle_event(data: dict[str, Any]) -> None:
    """Every field is untrusted: read through type checks, never assume a shape."""
    event_type = data.get("type") if isinstance(data.get("type"), str) else "unknown"
    related = describe_relationships(data)
    if event_type in ACCOUNT_EVENTS:
        print(f"{event_type}: account event{related}")
    elif event_type in INCOMING_EVENTS:
        # payment.settled / nip.inbound.completed mean the money is in the deposit account
        print(f"{event_type}: incoming money{related}")
    elif event_type in TRANSFER_EVENTS:
        print(f"{event_type}: transfer update{related}")
    elif event_type.startswith("customer."):
        print(f"{event_type}: customer update{related}")
    else:
        print(f"Unhandled Anchor event: {event_type}")


@app.post("/webhooks/anchor")
async def anchor_webhook(raw_body: bytes = Depends(verified_body)):
    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    # JSON:API: the event is body["data"] (id, type, attributes, relationships); body["included"]
    # holds the related resources when the webhook has Support Included on
    data = body.get("data") if isinstance(body.get("data"), dict) else {}
    # AtLeastOnce webhooks are retried: dedupe on the event id
    event_id = data.get("id")
    print(f"Anchor event {event_id if isinstance(event_id, str) else '(no id)'}")
    handle_event(data)

    # Anchor treats 200 as success: answer 200 (not 202/204), quickly
    return JSONResponse({"received": True}, status_code=200)
