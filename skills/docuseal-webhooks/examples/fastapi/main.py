# Generated with: docuseal-webhooks skill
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

# X-Docuseal-Signature: <unix seconds>.<64 lowercase hex>
SIGNATURE_HEADER_FORMAT = re.compile(r"(\d+)\.([0-9a-f]{64})", re.ASCII)

FORM_EVENTS = {"form.viewed", "form.started", "form.completed", "form.declined"}
SUBMISSION_EVENTS = {"submission.created", "submission.completed", "submission.expired", "submission.archived"}
TEMPLATE_EVENTS = {"template.created", "template.updated", "template.archived"}


def tolerance_from_env() -> int:
    """Optional timestamp window, read from DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS.

    Unset or 0 = no window (the default). A positive whole number of seconds rejects timestamps
    further than that from now. DocuSeal's sample uses 300 (5 minutes); leave it off (or wide)
    behind Hookdeck, whose retries and replays resend the original timestamp.
    """
    value = os.environ.get("DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS", "")
    return int(value) if re.fullmatch(r"[0-9]+", value, re.ASCII) else 0


def verify_docuseal_signature(
    raw_body: bytes,
    header: str | None,
    secret: str,
    tolerance_seconds: int = 0,
    now: int | None = None,
) -> tuple[bool, str | None]:
    """Verify a DocuSeal webhook signature (HMAC mode).

    DocuSeal sends ``X-Docuseal-Signature: <timestamp>.<hex>``, where hex is the HMAC-SHA256 of
    ``<timestamp>.<raw body>``, keyed with the whole whsec_... secret as UTF-8 (prefix included,
    not base64-decoded). tolerance_seconds > 0 also rejects timestamps further than that from
    now; 0 (the default) skips the check. Returns (valid, error).
    """
    if not header:
        return False, "Missing signature header"
    # fullmatch: digits-only timestamp, exactly 64 lowercase hex characters, nothing else
    match = SIGNATURE_HEADER_FORMAT.fullmatch(header)
    if not match:
        return False, "Malformed signature header"
    timestamp, signature = match.group(1), match.group(2)

    signed = timestamp.encode("ascii") + b"." + raw_body
    expected = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature.encode("ascii"), expected.encode("ascii")):
        return False, "Signature mismatch"
    # The timestamp is signed, so it can be trusted once the HMAC matches
    current = int(time.time()) if now is None else now
    if tolerance_seconds > 0 and abs(current - int(timestamp)) > tolerance_seconds:
        return False, "Timestamp outside the tolerance window"
    return True, None


async def verified_body(
    request: Request,
    x_docuseal_signature: str | None = Header(default=None),
) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    secret = os.environ.get("DOCUSEAL_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(status_code=500, detail="Webhook secret not configured")
    # Read the exact bytes BEFORE parsing: the signature covers "<timestamp>.<raw body>"
    raw_body = await request.body()
    valid, error = verify_docuseal_signature(raw_body, x_docuseal_signature, secret, tolerance_from_env())
    if not valid:
        print(f"DocuSeal webhook signature verification failed: {error}")
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def _str(value: Any) -> str | None:
    return value if isinstance(value, str) else None


def _id(value: Any) -> Any:
    return value if isinstance(value, (int, str)) and not isinstance(value, bool) else "unknown"


def handle_event(event_type: str, data: dict[str, Any]) -> None:
    """Every body is { event_type, timestamp, data }; data is a submitter, submission or template."""
    if event_type in FORM_EVENTS:
        # data is the submitter (one signing party)
        email = _str(data.get("email")) or "unknown"
        detail = ""
        reason = _str(data.get("decline_reason"))
        if event_type == "form.declined" and reason:
            detail = f": {reason}"
        documents = data.get("documents")
        if event_type == "form.completed" and isinstance(documents, list):
            detail = f" ({len(documents)} document(s))"
        print(f"{event_type}: submitter {_id(data.get('id'))} <{email}> on submission {_id(data.get('submission_id'))}{detail}")
    elif event_type in SUBMISSION_EVENTS:
        status = _str(data.get("status"))
        print(f"{event_type}: submission {_id(data.get('id'))}" + (f" ({status})" if status else ""))
    elif event_type in TEMPLATE_EVENTS:
        print(f'{event_type}: template {_id(data.get("id"))} "{_str(data.get("name")) or "unknown"}"')
    else:
        print(f"Unhandled DocuSeal event: {event_type}")


@app.post("/webhooks/docuseal")
async def docuseal_webhook(raw_body: bytes = Depends(verified_body)):
    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if (
        not isinstance(body, dict)
        or not isinstance(body.get("event_type"), str)
        or not isinstance(body.get("data"), dict)
    ):
        raise HTTPException(status_code=400, detail="Expected { event_type, timestamp, data }")

    # Retries reuse the event's timestamp: event_type + data.id + timestamp makes a dedupe key
    print(f"DocuSeal event {body['event_type']}:{_id(body['data'].get('id'))}:{_str(body.get('timestamp')) or ''}")
    handle_event(body["event_type"], body["data"])

    # Respond 2xx quickly; failed deliveries (4xx/5xx) are retried
    return {"received": True}
