# Generated with: billit-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
import time
from typing import List, Optional, Tuple

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# s= is the lowercase hex HMAC-SHA256 digest: 64 hex characters
SIG_RE = re.compile(r"[0-9a-fA-F]{64}")
# t= is a Unix timestamp in seconds
TS_RE = re.compile(r"[0-9]+")


def parse_billit_signature(header: Optional[str]) -> Optional[Tuple[str, List[str]]]:
    """Parse a Billit-Signature header: "t=<unix seconds>,s=<hex>".

    Split on ',', then each part on its first '='. Values are kept exactly as sent.
    Returns (timestamp, signatures) or None.
    """
    if not header:
        return None
    timestamp = None
    signatures: List[str] = []
    for part in header.split(","):
        key, sep, value = part.partition("=")
        if not sep:
            continue
        key = key.strip()
        if key == "t" and timestamp is None:
            timestamp = value
        elif key == "s":
            signatures.append(value)
    if timestamp is None or not TS_RE.fullmatch(timestamp) or not signatures:
        return None
    return timestamp, signatures


def verify_billit_signature(raw_body: bytes, header: Optional[str], secret: Optional[str]) -> bool:
    """Verify a Billit webhook signature.

    hex(HMAC-SHA256(webhook Secret, "<t>." + raw body)), compared in constant time.
    """
    if not secret:
        return False
    parsed = parse_billit_signature(header)
    if parsed is None:
        return False
    timestamp, signatures = parsed

    # Signed message as bytes: timestamp + "." + raw body, never re-serialized
    message = b"".join([timestamp.encode("utf-8"), b".", raw_body])
    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()

    for signature in signatures:
        # Validate the format before decoding
        if not SIG_RE.fullmatch(signature):
            continue
        if hmac.compare_digest(bytes.fromhex(signature), expected):
            return True
    return False


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original Billit-Signature header.
    The timestamp is Unix SECONDS."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not TS_RE.fullmatch(timestamp):
        return False
    if now is None:
        now = time.time()
    return abs(now - int(timestamp)) <= tolerance_seconds


def describe_billit_event(event: dict) -> dict:
    """Read the entity type, update type and id from a Billit payload.

    Documented payloads use UpdatedEntityType / WebhookUpdateTypeTC / UpdatedEntityID;
    the signature page's sample body uses EntityType / OrderID, so fall back to those.
    """
    detail = event.get("EntityDetail") if isinstance(event.get("EntityDetail"), dict) else {}
    order_message = detail.get("OrderMessage") if isinstance(detail.get("OrderMessage"), dict) else {}
    info = detail.get("AdditionalMessageInformation") or detail.get("MessageAdditionalInformation") or {}

    def first(*values):
        return next((v for v in values if v is not None), None)

    return {
        "entity_type": first(event.get("UpdatedEntityType"), event.get("EntityType")),
        "update_type": first(event.get("WebhookUpdateTypeTC"), event.get("UpdateType")),
        "entity_id": first(event.get("UpdatedEntityID"), event.get("OrderID")),
        "order_id": first(order_message.get("OrderID"), detail.get("OrderID"), event.get("OrderID")),
        "flow_state": info.get("EInvoiceFlowState") if isinstance(info, dict) else None,
    }


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("BILLIT_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/billit")
async def billit_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    header = request.headers.get("billit-signature")

    # Verify the signature before trusting the payload
    if not verify_billit_signature(raw_body, header, os.environ.get("BILLIT_WEBHOOK_SECRET")):
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    timestamp, _ = parse_billit_signature(header)
    if not is_timestamp_fresh(timestamp, _tolerance()):
        return JSONResponse({"error": "Timestamp outside tolerance"}, status_code=401)

    # Parse only after verification
    try:
        event = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(event, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    info = describe_billit_event(event)
    entity_type = info["entity_type"]
    update_type = info["update_type"]
    entity_id = info["entity_id"]
    print(f"Received Billit {entity_type}/{update_type} (entity {entity_id})")

    # Dispatch on entity type (Order | Message) and update type (I | U | D)
    if entity_type == "Order":
        if update_type == "I":
            print(f"Document {entity_id} created")
        elif update_type == "U":
            # Order payloads are short: GET /v1/orders/{orderID} for the full document
            print(f"Document {entity_id} updated")
        elif update_type == "D":
            print(f"Document {entity_id} deleted")
        else:
            print(f"Unhandled Order update type: {update_type}")
    elif entity_type == "Message":
        # Transport status for a document (Peppol, SDI, email, ...), matched on OrderID
        flow_state = info["flow_state"] or "no flow state yet"
        print(f"Message {entity_id} ({update_type}) for order {info['order_id']}: {flow_state}")
        if info["flow_state"] == "Refused":
            print(f"Order {info['order_id']} was refused")
    else:
        print(f"Unhandled Billit entity type: {entity_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
