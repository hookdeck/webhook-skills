# Generated with: finix-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
import time
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request

load_dotenv()

app = FastAPI()

TIMESTAMP_FORMAT = re.compile(r"\d+", re.ASCII)
SIG_FORMAT = re.compile(r"[0-9a-fA-F]{64}", re.ASCII)


def parse_finix_signature(header: str | None) -> tuple[str, list[str]] | None:
    """Parse ``Finix-Signature: timestamp=<epoch seconds>, sig=<hex>``.

    Finix's docs say to accept the event if ANY provided signature matches, so every ``sig=``
    entry is collected (lowercased: Finix says to compare case-insensitively).
    """
    if not header:
        return None
    timestamp: str | None = None
    sigs: list[str] = []
    for part in header.split(","):
        key, sep, value = part.strip(" \t").partition("=")
        if not sep:
            return None
        if key == "timestamp":
            if timestamp is not None or not TIMESTAMP_FORMAT.fullmatch(value):
                return None
            timestamp = value
        elif key == "sig":
            if not SIG_FORMAT.fullmatch(value):
                return None
            sigs.append(value.lower())
        else:
            return None
    return (timestamp, sigs) if timestamp is not None and sigs else None


def tolerance_from_env() -> int:
    """Optional timestamp window, read from FINIX_WEBHOOK_TOLERANCE_SECONDS.

    Unset or 0 = no window (the default). A positive whole number of seconds rejects timestamps
    further than that from now. Finix recommends 300 (5 minutes); leave it off (or wide) behind
    Hookdeck, whose retries and replays resend the original timestamp.
    """
    value = os.environ.get("FINIX_WEBHOOK_TOLERANCE_SECONDS", "")
    return int(value) if re.fullmatch(r"[0-9]+", value, re.ASCII) else 0


def verify_finix_signature(
    raw_body: bytes,
    header: str | None,
    signing_key: str,
    tolerance_seconds: int = 0,
    now: int | None = None,
) -> tuple[bool, str | None]:
    """Verify a Finix webhook signature: hex HMAC-SHA256 of ``<timestamp>:<raw body>``, keyed with
    the webhook's signing key as UTF-8 text (not hex-decoded). tolerance_seconds > 0 also rejects
    timestamps further than that from now; 0 (the default) skips the check. Returns (valid, error)."""
    if not header:
        return False, "Missing Finix-Signature header"
    parsed = parse_finix_signature(header)
    if not parsed:
        return False, "Malformed Finix-Signature header"
    timestamp, sigs = parsed

    signed = timestamp.encode("ascii") + b":" + raw_body
    expected = hmac.new(signing_key.encode("utf-8"), signed, hashlib.sha256).hexdigest().encode("ascii")
    if not any(hmac.compare_digest(sig.encode("ascii"), expected) for sig in sigs):
        return False, "Signature mismatch"
    # The timestamp is signed, so it can be trusted once a signature matches
    current = int(time.time()) if now is None else now
    if tolerance_seconds > 0 and abs(current - int(timestamp)) > tolerance_seconds:
        return False, "Timestamp outside the tolerance window"
    return True, None


def _str(value: Any) -> str | None:
    return value if isinstance(value, str) else None


def embedded_resource(body: dict[str, Any]) -> dict[str, Any]:
    """The resource is in _embedded under its plural name (e.g. _embedded.transfers[0])."""
    embedded = body.get("_embedded")
    if not isinstance(embedded, dict):
        return {}
    for value in embedded.values():
        if isinstance(value, list) and value and isinstance(value[0], dict):
            return value[0]
    return {}


def handle_event(body: dict[str, Any]) -> None:
    """Finix events are identified by entity + type, e.g. entity "transfer", type "created"."""
    event = f"{body['entity']}.{body['type']}"
    resource = embedded_resource(body)
    resource_id = _str(resource.get("id")) or "unknown"
    state = _str(resource.get("state")) or "unknown"
    if event in ("transfer.created", "transfer.updated"):
        amount = resource.get("amount")
        amount_text = amount if isinstance(amount, int) and not isinstance(amount, bool) else "unknown"
        currency = _str(resource.get("currency"))
        print(f"{event}: transfer {resource_id} for {amount_text}" + (f" {currency}" if currency else "") + f" is {state}")
    elif event in ("authorization.created", "authorization.updated"):
        print(f"{event}: authorization {resource_id} is {state}")
    elif event in ("dispute.created", "dispute.updated"):
        print(f"{event}: dispute {resource_id} is {state}")
    elif event in ("merchant.created", "merchant.updated", "merchant.underwritten"):
        print(f"{event}: merchant {resource_id} onboarding_state {_str(resource.get('onboarding_state')) or 'unknown'}")
    else:
        print(f"Unhandled Finix event: {event}")


@app.post("/webhooks/finix")
async def finix_webhook(request: Request, finix_signature: str | None = Header(default=None)):
    signing_key = os.environ.get("FINIX_WEBHOOK_SECRET")
    if not signing_key:
        raise HTTPException(status_code=500, detail="Webhook signing key not configured")

    # Read the exact bytes BEFORE parsing: the signature covers "<timestamp>:<raw body>"
    raw_body = await request.body()

    # When a webhook is created through the API, Finix sends an empty test event and only enables
    # the webhook if it gets a 2xx. Acknowledge an empty, unsigned body without processing anything.
    if not raw_body and finix_signature is None:
        print("Finix webhook validation request acknowledged")
        return {"received": True}

    valid, error = verify_finix_signature(raw_body, finix_signature, signing_key, tolerance_from_env())
    if not valid:
        print(f"Finix webhook signature verification failed: {error}")
        raise HTTPException(status_code=401, detail="Invalid signature")
    if not raw_body:
        return {"received": True}

    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict) or not isinstance(body.get("entity"), str) or not isinstance(body.get("type"), str):
        raise HTTPException(status_code=400, detail="Expected an event with entity and type")

    # Every event has a unique id (event_...): use it to skip duplicates
    print(f"Finix event {_str(body.get('id')) or '(no id)'}")
    handle_event(body)

    # Any 2xx stops retries; do slow work asynchronously
    return {"received": True}
