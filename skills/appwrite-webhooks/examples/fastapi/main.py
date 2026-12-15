# Generated with: appwrite-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
import time
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request

load_dotenv()

app = FastAPI()

# X-Appwrite-Webhook-Signature-256 is "sha256=" plus 64 lowercase hex characters
SIGNATURE_FORMAT = re.compile(r"sha256=[0-9a-f]{64}", re.ASCII)
# Appwrite's delivery ids are 32-character hex strings; accept any plain id without dots
DELIVERY_ID_FORMAT = re.compile(r"[A-Za-z0-9_-]{1,255}", re.ASCII)
# Unix time in seconds: digits only, checked before it is used
TIMESTAMP_FORMAT = re.compile(r"[0-9]{1,12}", re.ASCII)
# No timestamp window unless APPWRITE_WEBHOOK_TOLERANCE_SECONDS is set
DEFAULT_TOLERANCE_SECONDS = 0


def verify_appwrite_webhook(
    raw_body: bytes,
    delivery_id: str | None,
    timestamp: str | None,
    signature: str | None,
    secret: str,
    tolerance_seconds: int = DEFAULT_TOLERANCE_SECONDS,
    now: float | None = None,
) -> tuple[bool, str | None]:
    """Verify an Appwrite webhook (Appwrite Cloud and self-hosted 2.8+).

    X-Appwrite-Webhook-Signature-256 = "sha256=" + hex HMAC-SHA256(signature key,
    "<X-Appwrite-Webhook-Delivery-Id>.<X-Appwrite-Webhook-Timestamp>.<raw body>").
    Returns (valid, error).
    """
    # fullmatch: no prefix/suffix junk, and a trailing newline is rejected
    if not signature or not SIGNATURE_FORMAT.fullmatch(signature):
        return False, "Missing or malformed X-Appwrite-Webhook-Signature-256"
    if not delivery_id or not DELIVERY_ID_FORMAT.fullmatch(delivery_id):
        return False, "Missing or malformed X-Appwrite-Webhook-Delivery-Id"
    if not timestamp or not TIMESTAMP_FORMAT.fullmatch(timestamp):
        return False, "Missing or malformed X-Appwrite-Webhook-Timestamp"

    signed = f"{delivery_id}.{timestamp}.".encode("ascii") + raw_body
    digest = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature.encode("ascii"), f"sha256={digest}".encode("ascii")):
        return False, "Signature mismatch"

    # Optional window (APPWRITE_WEBHOOK_TOLERANCE_SECONDS): 0, the default, skips the check.
    # Appwrite signs a fresh timestamp on every attempt and recommends 300 seconds; behind Hookdeck,
    # retries and replays resend the original timestamp, so leave it off (or wide) there
    if tolerance_seconds > 0:
        current = int(now if now is not None else time.time())
        if abs(current - int(timestamp)) > tolerance_seconds:
            return False, "Timestamp outside the tolerance window"
    return True, None


def tolerance_from_env() -> int:
    """Optional timestamp window, read from APPWRITE_WEBHOOK_TOLERANCE_SECONDS.

    Unset or 0 = no window (the default). A positive whole number of seconds rejects timestamps
    further than that from now. Appwrite recommends 300 (5 minutes).
    """
    value = os.environ.get("APPWRITE_WEBHOOK_TOLERANCE_SECONDS")
    return int(value) if value and re.fullmatch(r"[0-9]+", value, re.ASCII) else DEFAULT_TOLERANCE_SECONDS


def parse_events(header: str | None) -> list[str]:
    """X-Appwrite-Webhook-Events lists every name the event matches, comma-separated and most
    specific first. It is NOT signed: use it for routing only, never for authorization."""
    if not header:
        return []
    return [name.strip() for name in header.split(",") if name.strip()]


async def verified_body(
    request: Request,
    x_appwrite_webhook_delivery_id: str | None = Header(default=None),
    x_appwrite_webhook_timestamp: str | None = Header(default=None),
    x_appwrite_webhook_signature_256: str | None = Header(default=None),
) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    secret = os.environ.get("APPWRITE_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(status_code=500, detail="Webhook secret not configured")
    # Read the exact bytes BEFORE parsing: the signature covers the raw body
    raw_body = await request.body()
    valid, error = verify_appwrite_webhook(
        raw_body,
        x_appwrite_webhook_delivery_id,
        x_appwrite_webhook_timestamp,
        x_appwrite_webhook_signature_256,
        secret,
        tolerance_from_env(),
    )
    if not valid:
        print(f"Appwrite webhook verification failed: {error}")
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def text(value: Any) -> str:
    return value if isinstance(value, str) else "unknown"


def handle_event(events: list[str], body: dict[str, Any]) -> None:
    """The body is the resource the event is about (a User, Row, File...); every field is untrusted."""
    if "users.*.create" in events:
        print(f"User created: {text(body.get('$id'))} ({text(body.get('email'))})")
    elif "users.*.delete" in events:
        print(f"User deleted: {text(body.get('$id'))}")
    elif "users.*.sessions.*.create" in events:
        print(f"Session created for user {text(body.get('userId'))}")
    elif "tablesdb.*.tables.*.rows.*.create" in events or "databases.*.collections.*.documents.*.create" in events:
        # tablesdb.* replaces the legacy databases.*.collections.*.documents.* names
        table = body.get("$tableId", body.get("$collectionId"))
        print(f"Row created: {text(body.get('$id'))} in table {text(table)}")
    elif "tablesdb.*.tables.*.rows.*.update" in events or "databases.*.collections.*.documents.*.update" in events:
        print(f"Row updated: {text(body.get('$id'))}")
    elif "buckets.*.files.*.create" in events:
        # Fires for every 5MB chunk: the file is complete when chunksUploaded equals chunksTotal
        done = isinstance(body.get("chunksTotal"), int) and body.get("chunksUploaded") == body.get("chunksTotal")
        print(f"File {text(body.get('$id'))} uploaded{'' if done else ' (chunk)'}")
    else:
        print(f"Unhandled Appwrite event: {events[0] if events else '(none)'}")


@app.post("/webhooks/appwrite")
async def appwrite_webhook(
    raw_body: bytes = Depends(verified_body),
    x_appwrite_webhook_events: str | None = Header(default=None),
    x_appwrite_webhook_delivery_id: str | None = Header(default=None),
):
    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    # The delivery id is signed and stays the same on every retry: use it as the idempotency key
    print(f"Appwrite delivery {x_appwrite_webhook_delivery_id}")
    handle_event(parse_events(x_appwrite_webhook_events), body)

    # Appwrite waits up to 15 seconds: respond quickly and do slow work asynchronously
    return {"received": True}
