# Generated with: paycor-webhooks skill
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

load_dotenv()

app = FastAPI()

# paycor-signature is the standard (padded) base64 of a 32-byte digest: 43 characters plus "="
SIGNATURE_FORMAT = re.compile(r"[A-Za-z0-9+/]{43}=", re.ASCII)
# The Date header is signed as-is (e.g. "Tue, 15 Dec 2026 10:00:00 GMT"): printable ASCII only
DATE_FORMAT = re.compile(r"[\x20-\x7e]{1,100}", re.ASCII)

EMPLOYEE_EVENTS = {
    "Employee.Created",
    "Employee.Modified",
    "Employee.Deleted",
    "Employee.Activation",
    "Employee.Deactivation",
}
LEGAL_ENTITY_EVENTS = {
    "LegalEntity.Activation",
    "LegalEntity.Deactivation",
    "LegalEntity.Onboarding",
    "LegalEntity.Offboarding",
}


def verify_paycor_signature(
    raw_body: bytes, signature: str | None, date: str | None, notification_url: str, secret: str
) -> tuple[bool, str | None]:
    """Verify a Paycor event notification.

    paycor-signature = base64(HMAC-SHA256(Event Secret, <Event Notification URL> + <raw body> + <Date header>)),
    concatenated with no separators. Returns (valid, error).
    """
    if not signature or not SIGNATURE_FORMAT.fullmatch(signature):
        return False, "Missing or malformed paycor-signature"
    if not date or not DATE_FORMAT.fullmatch(date):
        return False, "Missing or malformed Date header"
    message = notification_url.encode("utf-8") + raw_body + date.encode("ascii")
    expected = base64.b64encode(hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest())
    if not hmac.compare_digest(signature.encode("ascii"), expected):
        return False, "Signature mismatch"
    return True, None


async def verified_body(
    request: Request,
    paycor_signature: str | None = Header(default=None),
    date: str | None = Header(default=None),
) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    secret = os.environ.get("PAYCOR_EVENT_SECRET")
    # The URL comes from configuration, NOT from request.url or Host / X-Forwarded-* headers: proxies and
    # tunnels rewrite those, and the signed URL is the Event Notification URL set in AppCreator
    notification_url = os.environ.get("PAYCOR_NOTIFICATION_URL")
    if not secret or not notification_url:
        raise HTTPException(status_code=500, detail="Webhook verification not configured")
    # Read the exact bytes BEFORE parsing: the signature covers the raw body
    raw_body = await request.body()
    valid, error = verify_paycor_signature(raw_body, paycor_signature, date, notification_url, secret)
    if not valid:
        print(f"Paycor notification verification failed: {error}")
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def text(value: Any) -> str:
    if isinstance(value, bool):
        return "unknown"
    return str(value) if isinstance(value, (str, int, float)) else "unknown"


def handle_event(body: dict[str, Any]) -> None:
    """Notifications say WHAT changed (EventType, ItemId, Resource.Url); fetch the data from the
    Paycor API. Every field is untrusted."""
    event_type = body.get("EventType")
    resource = body.get("Resource") if isinstance(body.get("Resource"), dict) else {}
    if event_type in EMPLOYEE_EVENTS:
        print(f"{event_type}: employee {text(body.get('ItemId'))} in legal entity {text(body.get('LegalEntityId'))}")
    elif event_type == "Payroll.Payrun.Distributed":
        print(f"{event_type}: fetch {text(resource.get('Url'))}")
    elif event_type in LEGAL_ENTITY_EVENTS:
        print(f"{event_type}: legal entity {text(body.get('LegalEntityId'))}")
    else:
        print(f"Unhandled Paycor event: {text(event_type)} ({text(resource.get('Url'))})")


@app.post("/webhooks/paycor")
async def paycor_webhook(raw_body: bytes = Depends(verified_body)):
    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    # EventId identifies the event: use it as the idempotency key
    print(f"Paycor event {text(body.get('EventId'))}")
    handle_event(body)
    return {"received": True}
