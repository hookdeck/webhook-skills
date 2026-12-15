# Generated with: checkbook-webhooks skill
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

# signature: nonce=<nonce>,signature=<64 lowercase hex>, with optional whitespace after the comma.
# The nonce is printable ASCII without a comma; the signature is a hex SHA-256 HMAC.
SIGNATURE_HEADER_FORMAT = re.compile(
    r"nonce=([\x21-\x2b\x2d-\x7e]{1,256}),[ \t]*signature=([0-9a-f]{64})", re.ASCII
)


def parse_signature_header(header: str | None) -> tuple[str, str] | None:
    if not header:
        return None
    # fullmatch: no trailing newline or extra text is tolerated
    match = SIGNATURE_HEADER_FORMAT.fullmatch(header)
    return (match.group(1), match.group(2)) if match else None


def verify_checkbook_signature(raw_body: bytes, header: str | None, webhook_key: str) -> bool:
    """Verify a Checkbook webhook signature.

    Checkbook sends ``signature: nonce=<nonce>,signature=<hex>``. The hex is the HMAC-SHA256 of
    the raw request body bytes followed directly by the nonce, keyed with the webhook key (UTF-8).
    """
    parsed = parse_signature_header(header)
    if not parsed:
        return False
    nonce, signature = parsed
    expected = hmac.new(
        webhook_key.encode("utf-8"), raw_body + nonce.encode("ascii"), hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(signature.encode("ascii"), expected.encode("ascii"))


async def verified_body(request: Request, signature: str | None = Header(default=None)) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    webhook_key = os.environ.get("CHECKBOOK_WEBHOOK_KEY")
    if not webhook_key:
        raise HTTPException(status_code=500, detail="Webhook key not configured")
    # Read the exact bytes BEFORE parsing: the signature covers the raw body plus the nonce
    raw_body = await request.body()
    if not verify_checkbook_signature(raw_body, signature, webhook_key):
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def _str(value: Any) -> str | None:
    return value if isinstance(value, str) else None


def _number(value: Any) -> Any:
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else "unknown"


def handle_event(body: dict[str, Any]) -> None:
    """Checkbook names the object in ``type``; most webhooks report a new ``status`` for ``id``."""
    webhook_type = _str(body.get("type"))
    object_id = _str(body.get("id")) or "unknown"
    status = _str(body.get("status")) or "unknown"
    if webhook_type == "CHECK":
        # A payment changed status (IN_PROCESS, PAID, FAILED, PRINTED, VOID, EXPIRED, MAILED, REFUNDED)
        rail = _str(body.get("deposit_option"))
        print(f"Payment {object_id} is {status}" + (f" via {rail}" if rail else ""))
    elif webhook_type == "INVOICE":
        print(f"Invoice {object_id} is {status}")
    elif webhook_type == "ACCOUNT":
        print(f"Bank account {object_id} is {status}")
    elif webhook_type == "PREFUND_ACCOUNT":
        # Funds were applied to a wallet: amount and new balance, no status
        print(f"Wallet {object_id} received {_number(body.get('amount'))} (balance {_number(body.get('balance'))})")
    elif webhook_type == "CHECKBOOK":
        print(f"Checkbook order {object_id} is {status}")
    elif webhook_type == "USER":
        print(f"User {object_id} is {status}")
    else:
        print(f"Unhandled Checkbook webhook type: {webhook_type or '(none)'}")


@app.post("/webhooks/checkbook")
async def checkbook_webhook(raw_body: bytes = Depends(verified_body)):
    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    # No event id is sent: dedupe on type + id + status (+ event_ts when present)
    handle_event(body)

    # Respond 2xx within 10 seconds; do slow work asynchronously
    return {"received": True}
