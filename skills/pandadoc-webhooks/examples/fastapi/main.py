# Generated with: pandadoc-webhooks skill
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

# Hex HMAC-SHA256: 64 hex characters (PandaDoc sends lowercase)
SIGNATURE_FORMAT = re.compile(r"[0-9a-fA-F]{64}", re.ASCII)


def verify_pandadoc_signature(raw_body: bytes, signatures: list[str], shared_key: str) -> bool:
    """Verify a PandaDoc webhook signature.

    PandaDoc appends ``?signature=<hex>`` to the webhook URL: the hex HMAC-SHA256 of the raw request
    body bytes, keyed with the subscription's shared key (UTF-8). There is no signature header.
    ``signatures`` is every value of the ``signature`` query parameter: exactly one is accepted.
    """
    if len(signatures) != 1:  # missing or repeated
        return False
    signature = signatures[0]
    # Validate the exact format first; fullmatch also rejects a trailing newline
    if not SIGNATURE_FORMAT.fullmatch(signature):
        return False
    expected = hmac.new(shared_key.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature.lower().encode("ascii"), expected.encode("ascii"))


async def verified_body(request: Request) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    shared_key = os.environ.get("PANDADOC_WEBHOOK_KEY")
    if not shared_key:
        raise HTTPException(status_code=500, detail="Webhook key not configured")
    # Read the exact bytes BEFORE parsing: the signature covers the raw body only
    raw_body = await request.body()
    # The signature is in the query string (?signature=...), not a header
    if not verify_pandadoc_signature(raw_body, request.query_params.getlist("signature"), shared_key):
        # Never answer 410: PandaDoc deactivates the subscription on a 410
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def text(value: Any) -> str:
    return value if isinstance(value, str) else "unknown"


def handle_event(item: dict[str, Any]) -> None:
    """Every field is untrusted: read through type checks, never assume a shape."""
    event = text(item.get("event"))
    data = item.get("data") if isinstance(item.get("data"), dict) else {}
    doc_id = text(data.get("id"))
    if event == "document_state_changed":
        print(f"{event}: document {doc_id} is now {text(data.get('status'))}")
    elif event == "recipient_completed":
        action_by = data.get("action_by")
        by = text(action_by.get("email")) if isinstance(action_by, dict) else "unknown"
        print(f"{event}: {by} completed document {doc_id}")
    elif event == "document_completed_pdf_ready":
        # Download the signed PDF with the Download Protected Document endpoint
        print(f"{event}: PDF ready for document {doc_id}")
    elif event in ("document_updated", "document_deleted"):
        print(f"{event}: document {doc_id}")
    elif event == "document_creation_failed":
        error = data.get("error")
        detail = text(error.get("detail")) if isinstance(error, dict) else "unknown"
        print(f"{event}: document {doc_id} failed: {detail}")
    else:
        print(f"Unhandled PandaDoc event: {event}")


@app.post("/webhooks/pandadoc")
async def pandadoc_webhook(
    raw_body: bytes = Depends(verified_body),
    x_pandadoc_webhook_event_id: str | None = Header(default=None),
):
    try:
        events = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    # The body is a JSON array: one delivery can carry several events
    if not isinstance(events, list):
        raise HTTPException(status_code=400, detail="Body must be a JSON array")

    # Dedupe on X-PandaDoc-Webhook-Event-Id (the same on a manual resend from Webhooks History)
    print(f"PandaDoc delivery {x_pandadoc_webhook_event_id or '(no id)'}: {len(events)} event(s)")
    for item in events:
        if isinstance(item, dict):
            handle_event(item)

    # Respond within 20 seconds; any status below 400 counts as delivered
    return {"received": True}
