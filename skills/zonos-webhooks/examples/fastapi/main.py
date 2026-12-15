# Generated with: zonos-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import hashlib
import hmac
import json
import os
import re
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Query, Request

load_dotenv()

app = FastAPI()

# zonos-signature: "timestamp=<epoch ms>,hmac=<base64>" (tolerate one space after the comma).
# The hmac is standard padded base64 of a 32-byte digest: 43 characters plus "="
SIGNATURE_FORMAT = re.compile(r"timestamp=([0-9]+), ?hmac=([A-Za-z0-9+/]{43}=)", re.ASCII)
TYPE_FORMAT = re.compile(r"[A-Z][A-Z_]*", re.ASCII)


def verify_zonos_signature(raw_body: bytes, signature_header: str | None, secret: str) -> bool:
    """Verify a Zonos webhook signature.

    The hmac is base64(HMAC-SHA256(secret, raw body)), keyed with the secret returned when the
    webhook was created (as UTF-8). The timestamp is NOT part of the signed content.
    """
    if not signature_header:
        return False
    # Validate the format first (exact length and alphabet); fullmatch rejects a trailing newline
    match = SIGNATURE_FORMAT.fullmatch(signature_header)
    if not match:
        return False
    digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
    # Compare the base64 strings exactly, as bytes (keep the "=" padding)
    return hmac.compare_digest(match.group(2).encode("ascii"), base64.b64encode(digest))


def webhook_type(body: dict[str, Any], query_type: str | None) -> str | None:
    """Shipment, order modification and order return bodies carry a signed `eventType`.

    Order bodies (ORDER_CREATED, ORDER_STATUS_CHANGED, ORDER_CANCELED) are the Order itself with
    no type, so give each order webhook its own URL, e.g. /webhooks/zonos?type=ORDER_CREATED
    (the query string is not signed).
    """
    event_type = body.get("eventType")
    if isinstance(event_type, str) and TYPE_FORMAT.fullmatch(event_type):
        return event_type
    if query_type and TYPE_FORMAT.fullmatch(query_type):
        return query_type
    return None


def text(value: Any) -> str:
    return value if isinstance(value, str) else "unknown"


def handle_event(event_type: str | None, body: dict[str, Any]) -> None:
    """Every field of the body is untrusted: read through type checks, never assume a shape."""
    if event_type in ("ORDER_CREATED", "ORDER_STATUS_CHANGED", "ORDER_CANCELED"):
        print(f"{event_type}: order {text(body.get('id'))} #{text(body.get('accountOrderNumber'))} ({text(body.get('status'))})")
    elif event_type in ("ORDER_MODIFICATION_CREATED", "ORDER_MODIFICATION_STATUS_CHANGED", "ORDER_MODIFICATION_COMMITTED"):
        # Only the ID is sent: query orderModification through the GraphQL API for details
        print(f"{event_type}: modification {text(body.get('orderModificationId'))}")
    elif event_type in ("ORDER_RETURN_CREATED", "ORDER_RETURN_STATUS_CHANGED", "ORDER_RETURN_COMPLETED"):
        # Only the ID is sent: query orderReturn through the GraphQL API for details
        print(f"{event_type}: return {text(body.get('orderReturnId'))}")
    elif event_type in ("SHIPMENT_CREATED", "SHIPMENT_CANCELED"):
        tracking = body.get("tracking") if isinstance(body.get("tracking"), dict) else {}
        print(f"{event_type}: shipment {text(body.get('id'))} tracking {text(tracking.get('number'))}")
    elif event_type is None:
        print(f"Zonos webhook without a type (id {text(body.get('id'))}); add ?type=<WebhookType> to its URL")
    else:
        print(f"Unhandled Zonos webhook type: {event_type}")


@app.post("/webhooks/zonos")
async def zonos_webhook(
    request: Request,
    zonos_signature: str | None = Header(default=None),
    type: str | None = Query(default=None),
):
    secret = os.environ.get("ZONOS_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(status_code=500, detail="Webhook secret not configured")

    # Read the exact bytes BEFORE parsing: the signature covers the raw body only
    raw_body = await request.body()
    if not verify_zonos_signature(raw_body, zonos_signature, secret):
        raise HTTPException(status_code=401, detail="Invalid signature")

    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    handle_event(webhook_type(body, type), body)

    # Answer quickly with a 2xx and do slow work asynchronously
    return {"received": True}
