# Generated with: camel-ai-webhooks skill
# https://github.com/hookdeck/webhook-skills
"""camelAI (camelRun v2) webhook receiver for FastAPI.

camelRun v2 webhooks are signed with a custom HMAC header:
  X-CamelRun-Signature  t=<unixSeconds>,v1=<hmacSha256Hex>
  X-CamelRun-Event      the event type (e.g. "run.completed")
  X-CamelRun-Delivery   unique event id (evt_...), stable across retries
  X-CamelRun-Timestamp  Unix seconds, matching `t` in the signature

Signed content: f"{t}.{raw_body}" -- HMAC-SHA256, hex-encoded. The key is the
endpoint's secret verbatim: there is no prefix to strip and nothing to
base64-decode.

This replaces the Standard Webhooks scheme camelRun v1 used (webhook-id /
webhook-timestamp / webhook-signature with a base64 digest and a `whsec_`
secret). v1 headers are not accepted here; see references/verification.md.
"""

import hashlib
import hmac
import json
import logging
import os
import re
import time
from typing import Any, Dict, Optional, Tuple

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request

load_dotenv()

logger = logging.getLogger("camel-ai-webhooks")
logging.basicConfig(level=logging.INFO)

app = FastAPI(title="camelAI Webhook Handler")

# Default freshness window, matching camelAI's own reference verifier.
DEFAULT_MAX_AGE_SECONDS = 300

# In-memory dedupe for the demo. Use Redis or your database in production.
# Delivery is at least once and the event id is stable across retries.
processed_event_ids: set = set()

_DIGITS = re.compile(r"\A[0-9]+\Z")
_HEX = re.compile(r"\A[0-9a-fA-F]+\Z")


def parse_signature_header(header: Optional[str]) -> Optional[Tuple[str, str]]:
    """Parse ``t=<unixSeconds>,v1=<hex>`` into ``(timestamp, signature)``.

    ``t`` is required to be a plain run of digits. camelAI's published verifier
    reads it as a number and then interpolates the result back into the signed
    string, so restricting it to digits keeps this implementation
    byte-identical to theirs for every value a real delivery can carry, with no
    room for a numeric round-trip to change the signed content.

    Returns None if the header is missing or malformed.
    """
    if not header:
        return None

    parts: Dict[str, str] = {}
    for part in header.split(","):
        key, sep, value = part.partition("=")
        if not sep:
            continue
        parts[key.strip()] = value.strip()

    timestamp = parts.get("t", "")
    signature = parts.get("v1", "")
    if not timestamp or not _DIGITS.match(timestamp) or not signature:
        return None
    if not _HEX.match(signature) or len(signature) % 2 != 0:
        return None

    return timestamp, signature


def verify_camel_run_webhook(
    raw_body: bytes,
    signature_header: Optional[str],
    secret: str,
    max_age_seconds: Optional[int] = DEFAULT_MAX_AGE_SECONDS,
) -> bool:
    """Verify a camelRun v2 delivery.

    Recomputes HMAC-SHA256 over ``f"{t}.{raw_body}"`` and compares the hex
    digest in constant time. The freshness window is configurable because
    Hookdeck retries and replays resend the *original* timestamp: pass
    ``max_age_seconds=None`` to drop the window entirely and rely on event-id
    dedupe instead.
    """
    parsed = parse_signature_header(signature_header)
    if not parsed or not secret:
        return False

    timestamp, signature = parsed

    if max_age_seconds is not None:
        if abs(int(time.time()) - int(timestamp)) > max_age_seconds:
            return False

    signed = timestamp.encode() + b"." + raw_body
    expected = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()

    return hmac.compare_digest(signature.lower(), expected)


async def verified_event(request: Request) -> Dict[str, Any]:
    """FastAPI dependency: verify the signature on the raw body, then return the event."""
    # Fail closed: never accept unverified deliveries because a secret is missing.
    secret = os.environ.get("CAMEL_AI_WEBHOOK_SECRET")
    if not secret:
        logger.error("CAMEL_AI_WEBHOOK_SECRET is not set; rejecting delivery")
        raise HTTPException(status_code=500, detail="Webhook secret not configured")

    signature_header = request.headers.get("x-camelrun-signature")
    if not signature_header:
        raise HTTPException(status_code=400, detail="Missing X-CamelRun-Signature header")

    # request.body() is the exact bytes camelRun sent, whatever the Content-Type.
    raw_body = await request.body()

    if not verify_camel_run_webhook(raw_body, signature_header, secret):
        logger.error("camelRun webhook verification failed")
        raise HTTPException(status_code=400, detail="Invalid signature")

    # Parse only after the signature checks out.
    try:
        event = json.loads(raw_body)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid JSON payload")

    # A correctly signed but non-object body is not an event envelope.
    if not isinstance(event, dict):
        raise HTTPException(status_code=400, detail="Invalid payload")

    event.setdefault("id", request.headers.get("x-camelrun-delivery", ""))
    return event


def handle_event(event: Dict[str, Any]) -> None:
    event_type = event.get("type")
    data = event.get("data") or {}  # data fields vary by event type

    # Runs
    if event_type == "run.completed":
        # data: agentId, agentKey, runId, text, output, usage, filesChanged
        logger.info("%s: run %s finished", event_type, data.get("runId"))
    elif event_type in ("run.failed", "run.cancelled"):
        # run.failed carries `error`
        logger.info("%s: run %s", event_type, data.get("runId"))
    # Human input
    elif event_type == "run.input_required":
        logger.info("%s: run %s is waiting on input", event_type, data.get("runId"))
    # Dreaming (memory consolidation)
    elif event_type == "agent.dream_completed":
        logger.info("%s: agent %s consolidated memory", event_type, data.get("agentId"))
    # Voice
    elif event_type in (
        "voice.session.started",
        "voice.utterance",
        "voice.agent.replied",
        "voice.session.ended",
    ):
        logger.info("%s: %s", event_type, json.dumps(data))
    # Usage
    elif event_type == "usage.recorded":
        logger.info("Usage recorded: %s", json.dumps(data))
    else:
        # v1 types (run.started, input.requested, billing.*, end_user.credit.*)
        # are no longer documented and should not arrive on a v2 endpoint.
        logger.info("Unhandled camelRun event type: %s", event_type)


@app.post("/webhooks/camel-ai")
async def camel_ai_webhook(event: Dict[str, Any] = Depends(verified_event)):
    # Retries reuse the same event id; acknowledge duplicates with 200.
    event_id = event["id"]
    if event_id in processed_event_ids:
        return {"received": True, "duplicate": True}

    try:
        # Return a 2xx quickly and process heavy work asynchronously: in
        # production, enqueue here. Retries can reorder, so order by
        # event["createdAt"] (Unix MILLISECONDS in v2), not arrival.
        handle_event(event)
        processed_event_ids.add(event_id)
    except Exception:
        logger.exception("Error handling camelRun event")
        raise HTTPException(status_code=500, detail="Internal server error")

    return {"received": True}


@app.get("/health")
async def health():
    return {"status": "ok"}
