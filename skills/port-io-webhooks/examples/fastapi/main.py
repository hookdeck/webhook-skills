# Generated with: port-io-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import hashlib
import hmac
import json
import os
import re
import time
from typing import Any, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# x-port-signature is 'v1,' followed by the 44-character padded base64 of a 32-byte digest
SIG_RE = re.compile(r"v1,([A-Za-z0-9+/]{43}=)")


def verify_port_signature(
    raw_body: bytes,
    signature: Optional[str],
    timestamp: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify a Port webhook signature.

    x-port-signature = 'v1,' + base64(HMAC-SHA256(client_secret, f"{x-port-timestamp}.{raw body}"))
    """
    if not signature or not timestamp or not secret:
        return False
    match = SIG_RE.fullmatch(signature)
    if not match:
        return False

    # Build the signed message as bytes: timestamp header, '.', raw body
    try:
        message = b"".join([timestamp.encode("latin-1"), b".", raw_body])
    except UnicodeEncodeError:
        return False

    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    # Compare bytes, never str. Both are 44 ASCII characters here.
    return hmac.compare_digest(base64.b64encode(digest), match.group(1).encode("ascii"))


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original timestamp.
    The timestamp is Unix SECONDS."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not re.fullmatch(r"[0-9]+", timestamp):
        return False
    if now is None:
        now = time.time()
    return abs(now - int(timestamp)) <= tolerance_seconds


def get_port_event_type(body: dict) -> str:
    """Port's body is whatever the action/automation payload mapping produces.

    With the mapping recommended in this skill, automations forward the trigger
    data's `event` object ({resourceType, action, context, diff}), and the
    trigger type is derived from resourceType and which side of diff is null.
    Bodies without an `event` object are treated as self-service action runs.
    """
    event = body.get("event")
    if not isinstance(event, dict):
        return "SELF_SERVICE_ACTION"
    diff = event.get("diff") if isinstance(event.get("diff"), dict) else {}
    before = diff.get("before")
    after = diff.get("after")
    if event.get("resourceType") == "entity":
        if before is None and after is not None:
            return "ENTITY_CREATED"
        if before is not None and after is None:
            return "ENTITY_DELETED"
        if before is not None and after is not None:
            return "ENTITY_UPDATED"
    if event.get("resourceType") == "run":
        if before is None and after is not None:
            return "RUN_CREATED"
        if before is not None and after is not None:
            return "RUN_UPDATED"
    return "UNKNOWN"


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("PORT_IO_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


def _get(obj: Any, key: str) -> Any:
    return obj.get(key) if isinstance(obj, dict) else None


@app.post("/webhooks/port-io")
async def port_io_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("x-port-signature")
    timestamp = request.headers.get("x-port-timestamp")

    # Verify the signature before trusting the payload
    if not verify_port_signature(
        raw_body, signature, timestamp, os.environ.get("PORT_IO_WEBHOOK_SECRET")
    ):
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    if not is_timestamp_fresh(timestamp, _tolerance()):
        return JSONResponse({"error": "Timestamp outside tolerance"}, status_code=401)

    # Parse only after verification. The body is user-defined by the payload
    # mapping, so a non-JSON or non-object body is still a genuine Port request:
    # log it and acknowledge it rather than rejecting it.
    try:
        body = json.loads(raw_body)
    except ValueError:
        print(f"Received Port webhook with a non-JSON body: {raw_body!r}")
        return JSONResponse({"received": True})
    if not isinstance(body, dict):
        print(f"Received Port webhook with a non-object JSON body: {body!r}")
        return JSONResponse({"received": True})

    port_context = body.get("port_context") if isinstance(body.get("port_context"), dict) else {}
    run_id = port_context.get("runId")
    event_type = get_port_event_type(body)
    after = _get(_get(body.get("event"), "diff"), "after")
    print(f"Received Port {event_type} (run {run_id})")

    if event_type == "SELF_SERVICE_ACTION":
        # A user ran a self-service action. Inputs are spread at the root.
        # Async actions (the default): report the outcome with
        # PATCH https://api.port.io/v1/actions/runs/{runId}
        inputs = {k: v for k, v in body.items() if k != "port_context"}
        print(f"Action {port_context.get('action')} run {run_id} inputs: {inputs}")
    elif event_type == "ENTITY_CREATED":
        print(f"Entity created: {_get(after, 'blueprint')}/{_get(after, 'identifier')}")
    elif event_type == "ENTITY_UPDATED":
        print(f"Entity updated: {_get(after, 'blueprint')}/{_get(after, 'identifier')}")
    elif event_type == "RUN_CREATED":
        print(f"Action run created: {_get(after, 'id')} ({_get(_get(after, 'action'), 'identifier')})")
    else:
        # ENTITY_DELETED, RUN_UPDATED and anything else
        print(f"Unhandled Port event type: {event_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
