# Generated with: teamtailor-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import binascii
import hashlib
import hmac
import json
import os
import re
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request

load_dotenv()

app = FastAPI()

# TT-Signature (signature version v2) is standard base64 of "t=<timestamp>,v2=<64 lowercase hex>"
BASE64_FORMAT = re.compile(r"[A-Za-z0-9+/]+={0,2}", re.ASCII)
DECODED_FORMAT = re.compile(rb"t=([0-9]+),v2=([0-9a-f]{64})")


def parse_teamtailor_signature(header: str | None) -> tuple[str, str] | None:
    """Decode a TT-Signature header strictly. Returns (timestamp, hex signature) or None."""
    if not header or len(header) > 256 or len(header) % 4 or not BASE64_FORMAT.fullmatch(header):
        return None
    try:
        decoded = base64.b64decode(header, validate=True)
    except (binascii.Error, ValueError):
        return None
    # Re-encode to reject non-canonical base64 (stray bits in the last character)
    if base64.b64encode(decoded).decode("ascii") != header:
        return None
    match = DECODED_FORMAT.fullmatch(decoded)
    if not match:
        return None
    return match.group(1).decode("ascii"), match.group(2).decode("ascii")


def verify_teamtailor_signature(raw_body: bytes, signature_header: str | None, signature_key: str) -> bool:
    """Verify a Teamtailor company webhook signature (v2).

    v2 = hex(HMAC-SHA256(signature key, "<t>.<raw body>")), keyed with the webhook's signature
    key as UTF-8. The deprecated v1 scheme (an HMAC of the resource id only) is not accepted.
    """
    parsed = parse_teamtailor_signature(signature_header)
    if parsed is None:
        return False
    timestamp, signature = parsed
    signed = timestamp.encode("ascii") + b"." + raw_body
    expected = hmac.new(signature_key.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature.encode("ascii"), expected.encode("ascii"))


def text(value: Any) -> str:
    if isinstance(value, bool):
        return "unknown"
    return str(value) if isinstance(value, (str, int, float)) else "unknown"


def handle_event(payload: dict[str, Any]) -> None:
    """Every field of the body is untrusted: read through type checks, never assume a shape."""
    event = payload.get("event_name") if isinstance(payload.get("event_name"), str) else "(none)"
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
    attributes = data.get("attributes") if isinstance(data.get("attributes"), dict) else {}
    if event in ("candidate.create", "candidate.update"):
        print(f"{event}: candidate {text(data.get('id'))} {text(attributes.get('email'))}")
    elif event in ("job.create", "job.update"):
        print(f'{event}: job {text(data.get("id"))} "{text(attributes.get("title"))}" ({text(attributes.get("status"))})')
    elif event in ("job_application.create", "job_application.update"):
        # Respect transparent_recruiting_visible_at before telling a candidate about a rejection
        print(f"{event}: job application {text(data.get('id'))}")
    elif event in ("candidate.destroy", "job.destroy", "job_application.destroy"):
        print(f"{event}: {text(data.get('type'))} {text(data.get('id'))} deleted")
    elif event == "audit_event.create":
        # Audit event fields sit directly in payload, with snake_case keys
        print(
            f"audit_event.create: {text(payload.get('action'))} {text(payload.get('source_type'))} "
            f"{text(payload.get('source_id'))} by {text(payload.get('actor_label'))}"
        )
    else:
        print(f"Unhandled Teamtailor event: {event}")


@app.post("/webhooks/teamtailor")
async def teamtailor_webhook(
    request: Request,
    tt_signature: str | None = Header(default=None),
):
    signature_key = os.environ.get("TEAMTAILOR_WEBHOOK_SECRET")
    if not signature_key:
        raise HTTPException(status_code=500, detail="Webhook secret not configured")

    # Read the exact bytes BEFORE parsing: the v2 signature covers "<t>.<raw body>"
    raw_body = await request.body()
    if not verify_teamtailor_signature(raw_body, tt_signature, signature_key):
        # v1 signatures land here too: set the webhook's signature version to v2
        raise HTTPException(status_code=401, detail="Invalid signature")

    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict) or not isinstance(body.get("payload"), dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object with a payload object")

    handle_event(body["payload"])

    # Teamtailor doesn't retry failed deliveries: answer fast, do slow work async
    return {"received": True}
