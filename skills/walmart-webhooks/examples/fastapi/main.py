# Generated with: walmart-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import hmac
import json
import os
import re
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request

load_dotenv()

app = FastAPI()

# Walmart Marketplace notifications are NOT signed. Each subscription can carry
# optional `authDetails`, and Walmart sends the credential in the header named by
# `authHeaderName` (Walmart's examples use `Authorization`). This handler checks
# BASIC_AUTH: the Base64 of `userName:password`, with or without the `Basic `
# prefix (Walmart's supplier docs show the prefix; the Marketplace reference
# doesn't). OAUTH sends `Bearer <token>` from your own token URL; HMAC's encoding
# isn't published, so it isn't implemented here.


def verify_walmart_basic_auth(header_value: Optional[str], user: str, password: str) -> Optional[bool]:
    """Return None when credentials aren't configured, so the caller fails closed."""
    if not user or not password:
        return None
    if not header_value:
        return False
    expected = base64.b64encode(f"{user}:{password}".encode("utf-8")).decode("ascii")
    value = re.sub(r"^basic\s+", "", header_value, flags=re.IGNORECASE).strip()
    return hmac.compare_digest(value, expected)


def describe_event(body: dict) -> dict:
    """source.eventType plus the sub-type ORDER_UPDATES, performance and MCS returns carry."""
    source = body.get("source") or {}
    payload = body.get("payload") or {}
    sub_type = (
        (payload.get("meta") or {}).get("subEventType")
        or payload.get("subEventType")
        or payload.get("notificationType")
        or (payload.get("header") or {}).get("eventName")
    )
    # Walmart's examples reuse one eventId across events: key on the type too.
    key = ":".join(str(p) for p in (source.get("eventId"), source.get("eventType"), sub_type) if p)
    return {
        "event_type": source.get("eventType"),
        "event_id": source.get("eventId"),
        "sub_type": sub_type,
        "dedupe_key": key,
        "payload": payload,
    }


@app.post("/webhooks/walmart")
async def walmart_webhook(request: Request):
    header_name = os.environ.get("WALMART_AUTH_HEADER", "authorization")
    ok = verify_walmart_basic_auth(
        request.headers.get(header_name),
        os.environ.get("WALMART_WEBHOOK_USERNAME", ""),
        os.environ.get("WALMART_WEBHOOK_PASSWORD", ""),
    )
    if ok is None:
        raise HTTPException(status_code=500, detail="Webhook credentials not configured")
    if not ok:
        raise HTTPException(status_code=401, detail="Invalid credentials")

    try:
        body = json.loads(await request.body())
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Invalid JSON")

    event = describe_event(body)
    if not event["event_type"]:
        raise HTTPException(status_code=400, detail="Missing source.eventType")

    # Your code: skip event["dedupe_key"] if already processed, store the body,
    # then return 2xx within Walmart's 3-second timeout and process from a queue.
    event_type = event["event_type"]
    if event_type == "ORDER_UPDATES":
        pass  # sub_type: PO_CREATED, PO_LINE_AUTOCANCELLED, INTENT_TO_CANCEL or FRAUD_CANCEL
    elif event_type in ("PO_CREATED", "PO_LINE_AUTOCANCELLED", "INTENT_TO_CANCEL"):
        pass  # Legacy standalone order events, removed on December 15, 2026
    elif event_type == "SELLER_PERFORMANCE_NOTIFICATIONS":
        pass  # sub_type: ALARMS or REPORT

    return {"received": True}


@app.get("/health")
async def health():
    return {"status": "ok"}
