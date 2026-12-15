# Generated with: talkable-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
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

# Standard base64 of the 64-character hex digest: 86 characters plus "=="
SIGNATURE_FORMAT = re.compile(r"[A-Za-z0-9+/]{86}==", re.ASCII)
TIMESTAMP_FORMAT = re.compile(r"\d+", re.ASCII)

EMAIL_ACTIONS = {"refund", "offer_share", "sync_signups", "sync_email_optins", "sync_phone_optins", "unsubscribe"}


def tolerance_from_env() -> int:
    """Optional timestamp window, read from TALKABLE_WEBHOOK_TOLERANCE_SECONDS.

    It applies only to deliveries that carry x-talkable-timestamp ("Add timestamp to signature"
    mode). Unset or 0 = no window (the default). A positive whole number of seconds rejects
    timestamps further than that from now. Talkable recommends 300; leave it off (or wide) behind
    Hookdeck, whose retries and replays resend the original timestamp.
    """
    value = os.environ.get("TALKABLE_WEBHOOK_TOLERANCE_SECONDS", "")
    return int(value) if re.fullmatch(r"[0-9]+", value, re.ASCII) else 0


def verify_talkable_signature(
    raw_body: bytes,
    signature_header: str | None,
    timestamp_header: str | None,
    key: str,
    require_timestamp: bool = False,
    tolerance_seconds: int = 0,
    now: float | None = None,
) -> tuple[bool, str | None]:
    """Verify a Talkable Custom App webhook signature. Returns (valid, error).

    x-talkable-signature is base64 of the lowercase HEX TEXT of HMAC-SHA256(webhook key, message).
    The message is the raw body, or "<x-talkable-timestamp>.<raw body>" when the
    "Add timestamp to signature" option is on. tolerance_seconds > 0 also rejects a timestamp
    further than that from now; 0 (the default) skips the check.
    """
    # Validate the exact format first; fullmatch also rejects a trailing newline
    if not signature_header or not SIGNATURE_FORMAT.fullmatch(signature_header):
        return False, "Missing or malformed x-talkable-signature"
    message = raw_body
    # Like Talkable's examples, any x-talkable-timestamp header is treated as signed
    if timestamp_header is not None:
        if not TIMESTAMP_FORMAT.fullmatch(timestamp_header):
            return False, "Malformed x-talkable-timestamp"
        message = timestamp_header.encode("ascii") + b"." + raw_body
    elif require_timestamp:
        return False, "Missing x-talkable-timestamp"
    hex_digest = hmac.new(key.encode("utf-8"), message, hashlib.sha256).hexdigest()
    expected = base64.b64encode(hex_digest.encode("ascii"))
    if not hmac.compare_digest(signature_header.encode("ascii"), expected):
        return False, "Signature mismatch"
    # Optional window: the timestamp is signed, so it can be trusted once the HMAC matches
    if timestamp_header is not None and tolerance_seconds > 0:
        current = time.time() if now is None else now
        if abs(current - int(timestamp_header)) > tolerance_seconds:
            return False, "Timestamp outside the tolerance window"
    return True, None


async def verified_body(
    request: Request,
    x_talkable_signature: str | None = Header(default=None),
    x_talkable_timestamp: str | None = Header(default=None),
) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    key = os.environ.get("TALKABLE_WEBHOOK_KEY")
    if not key:
        raise HTTPException(status_code=500, detail="Webhook key not configured")
    # Read the exact bytes BEFORE parsing: the signature covers the raw body only
    raw_body = await request.body()
    valid, error = verify_talkable_signature(
        raw_body,
        x_talkable_signature,
        x_talkable_timestamp,
        key,
        require_timestamp=os.environ.get("TALKABLE_REQUIRE_TIMESTAMP") == "true",
        tolerance_seconds=tolerance_from_env(),
    )
    if not valid:
        print(f"Talkable webhook verification failed: {error}")
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def text(value: Any) -> str:
    if isinstance(value, bool):
        return "unknown"
    return str(value) if isinstance(value, (str, int, float)) else "unknown"


def detect_action(body: dict[str, Any]) -> str:
    """Custom App bodies carry no event name by default. Read a fixed-text `action` attribute you
    add to each action's payload, or fall back to the action's documented default fields."""
    action = body.get("action")
    if isinstance(action, str) and action:
        return action
    if "referral_status" in body:
        return "referral"
    if "refund_subtotal" in body or "refunded_at" in body:
        return "refund"
    if "reason" in body:
        return "send_reward"
    if "share_type" in body:
        return "offer_share"
    if "event_number" in body or "event_category" in body:
        return "event"
    return "unknown"


def handle_event(body: dict[str, Any]) -> None:
    """Every field is untrusted: read through type checks, never assume a shape."""
    action = detect_action(body)
    if action in ("referral", "referral_create", "referral_status_change"):
        print(
            f"{action}: {text(body.get('referral_status'))} "
            f"(advocate {text(body.get('advocate_email'))}, friend {text(body.get('friend_email'))})"
        )
    elif action == "send_reward":
        print(
            f"{action}: {text(body.get('reason'))} reward {text(body.get('amount'))} "
            f"coupon {text(body.get('coupon_code'))}"
        )
    elif action == "event":
        print(
            f"{action}: {text(body.get('type'))} {text(body.get('event_number'))} "
            f"{text(body.get('subtotal'))} {text(body.get('currency_iso_code'))}"
        )
    elif action in EMAIL_ACTIONS:
        print(f"{action}: {text(body.get('email'))}")
    else:
        print(f"Unhandled Talkable action: {action}")


@app.post("/webhooks/talkable")
async def talkable_webhook(raw_body: bytes = Depends(verified_body)):
    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    # Failed deliveries can be retried: dedupe on an id you add as a payload attribute
    # (e.g. event_id = {{ origin.id }})
    handle_event(body)

    return {"received": True}
