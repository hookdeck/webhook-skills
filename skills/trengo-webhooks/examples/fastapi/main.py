# Generated with: trengo-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
from typing import Any
from urllib.parse import parse_qsl

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request

load_dotenv()

app = FastAPI()

# Trengo-Signature: <unix seconds>;<64 lowercase hex>
SIGNATURE_HEADER_FORMAT = re.compile(r"(\d+);([0-9a-f]{64})", re.ASCII)
WEBHOOK_TYPE_FORMAT = re.compile(r"[A-Z][A-Z0-9_]*", re.ASCII)


def verify_trengo_signature(raw_body: bytes, header: str | None, signing_secret: str) -> tuple[bool, str | None]:
    """Verify a Trengo webhook signature.

    Trengo sends ``Trengo-Signature: <timestamp>;<hex>``, where hex is the lowercase hex
    HMAC-SHA256 of ``<timestamp>.<raw body>``, keyed with the webhook's signing secret (UTF-8).
    """
    if not header:
        return False, "Missing Trengo-Signature header"
    # fullmatch: digits-only timestamp, exactly 64 lowercase hex characters, nothing else
    match = SIGNATURE_HEADER_FORMAT.fullmatch(header)
    if not match:
        return False, "Malformed Trengo-Signature header"
    timestamp, signature = match.group(1), match.group(2)
    signed = timestamp.encode("ascii") + b"." + raw_body
    expected = hmac.new(signing_secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature.encode("ascii"), expected.encode("ascii")):
        return False, "Signature mismatch"
    return True, None


async def verified_body(request: Request, trengo_signature: str | None = Header(default=None)) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    signing_secret = os.environ.get("TRENGO_SIGNING_SECRET")
    if not signing_secret:
        raise HTTPException(status_code=500, detail="Signing secret not configured")
    # Read the exact bytes BEFORE parsing: the signature covers "<timestamp>.<raw body>"
    raw_body = await request.body()
    valid, error = verify_trengo_signature(raw_body, trengo_signature, signing_secret)
    if not valid:
        print(f"Trengo webhook signature verification failed: {error}")
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def parse_body(raw_body: bytes, content_type: str | None) -> dict[str, Any] | None:
    """Parse the body by content type. Trengo posts application/x-www-form-urlencoded; JSON is
    accepted too. Form fields stay flat: nested fields keep their bracketed names
    (e.g. "referral[source_type]"). Returns None when the body can't be parsed."""
    media_type = (content_type or "").split(";")[0].strip().lower()
    text = raw_body.decode("utf-8", errors="replace")
    if media_type == "application/x-www-form-urlencoded":
        return dict(parse_qsl(text, keep_blank_values=True))
    if media_type == "application/json":
        try:
            parsed = json.loads(text)
        except (ValueError, RecursionError):
            return None
        return parsed if isinstance(parsed, dict) else None
    return None


def resolve_type(fields: dict[str, Any], query_type: str | None) -> str | None:
    """The body's ``type`` (WHATSAPP_* webhooks) wins over the URL's ?type= label."""
    for candidate in (fields.get("type"), query_type):
        if isinstance(candidate, str) and WEBHOOK_TYPE_FORMAT.fullmatch(candidate):
            return candidate
    return None


def _val(value: Any) -> Any:
    return value if isinstance(value, (str, int)) and not isinstance(value, bool) else "unknown"


def handle_event(webhook_type: str | None, fields: dict[str, Any]) -> None:
    """Each Trengo webhook has ONE type, chosen when it is created. Only the WHATSAPP_* payloads
    carry it in a ``type`` field, so this example also reads it from a ``type`` query parameter
    that you add to each webhook's URL, e.g. https://example.com/webhooks/trengo?type=INBOUND"""
    f = {key: _val(fields.get(key)) for key in (
        "message_id", "ticket_id", "channel_id", "user_name", "status", "assigned_to",
        "merged_and_deleted_ticket_id", "label_name", "from", "to", "contact_id",
    )}
    if webhook_type in ("INBOUND", "OUTBOUND"):
        print(f"{webhook_type} message {f['message_id']} on ticket {f['ticket_id']} (channel {f['channel_id']})")
    elif webhook_type == "NOTE":
        print(f"NOTE {f['message_id']} on ticket {f['ticket_id']} by {f['user_name']}")
    elif webhook_type in ("TICKET_CREATED", "TICKET_CLOSED", "TICKET_MARKED_AS_SPAM", "TICKET_UNMARKED_AS_SPAM"):
        print(f"{webhook_type}: ticket {f['ticket_id']}")
    elif webhook_type == "TICKET_REOPENED":
        print(f"TICKET_REOPENED: ticket {f['ticket_id']} is {f['status']}")
    elif webhook_type == "TICKET_ASSIGNED":
        print(f"TICKET_ASSIGNED: ticket {f['ticket_id']} to {f['assigned_to']}")
    elif webhook_type == "TICKET_MERGED":
        print(f"TICKET_MERGED: ticket {f['merged_and_deleted_ticket_id']} into {f['ticket_id']}")
    elif webhook_type in ("TICKET_LABEL_ADDED", "TICKET_LABEL_DELETED"):
        print(f'{webhook_type}: label "{f["label_name"]}" on ticket {f["ticket_id"]}')
    elif webhook_type in ("VOICE_CALL_STARTED", "VOICE_CALL_ENDED", "VOICE_CALL_RECORDED", "VOICE_CALL_MISSED"):
        print(f"{webhook_type}: ticket {f['ticket_id']} from {f['from']} to {f['to']}")
    elif webhook_type in ("WHATSAPP_MESSAGE_DELIVERY_FAILED", "WHATSAPP_MESSAGE_READ"):
        print(f"{webhook_type}: message {f['message_id']} on ticket {f['ticket_id']}")
    elif webhook_type in ("CONTACT_CREATED", "CONTACT_UPDATED", "CONTACT_DELETED"):
        print(f"{webhook_type}: contact {f['contact_id']}")
    else:
        print(f"Unhandled Trengo webhook type: {webhook_type or '(unknown)'}")


@app.post("/webhooks/trengo")
async def trengo_webhook(
    request: Request,
    raw_body: bytes = Depends(verified_body),
    webhook_type: str | None = Query(default=None, alias="type"),  # optional ?type= label in the URL
):
    # Parse only after verification, according to the content type
    fields = parse_body(raw_body, request.headers.get("content-type"))
    if fields is None:
        raise HTTPException(status_code=400, detail="Expected a form-encoded or JSON object body")

    handle_event(resolve_type(fields, webhook_type), fields)
    return {"received": True}
