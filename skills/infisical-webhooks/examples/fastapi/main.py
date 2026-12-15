# Generated with: infisical-webhooks skill
# https://github.com/hookdeck/webhook-skills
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

# x-infisical-signature: "t=<epoch ms>;<64 lowercase hex chars>"
SIGNATURE_FORMAT = re.compile(r"t=([0-9]+);([0-9a-f]{64})", re.ASCII)


def verify_infisical_signature(raw_body: bytes, signature_header: str | None, secret: str) -> bool:
    """Verify an Infisical webhook signature.

    The hex part is HMAC-SHA256 of the raw request body, keyed with the webhook's secret key
    (as UTF-8). The ``t=`` timestamp is NOT part of the signed content.
    """
    if not signature_header:
        return False
    # Check the exact format first; fullmatch rejects a trailing newline or extra parts
    match = SIGNATURE_FORMAT.fullmatch(signature_header)
    if not match:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(match.group(2).encode("ascii"), expected.encode("ascii"))


def text(value: Any) -> str:
    return value if isinstance(value, str) else "unknown"


def handle_event(body: dict[str, Any]) -> None:
    """Every field of the body is untrusted: read through type checks, never assume a shape."""
    event = body.get("event")
    project = body.get("project") if isinstance(body.get("project"), dict) else {}
    if event == "secrets.modified":
        path = f" {project['secretPath']}" if isinstance(project.get("secretPath"), str) else ""
        print(f"secrets.modified: {text(project.get('environment'))}{path} changed by {text(project.get('changedBy'))}")
        # e.g. trigger a redeploy or refresh cached secrets for that environment/path
    elif event == "secrets.rotation-failed":
        print(f"secrets.rotation-failed: {text(project.get('rotationName'))} ({text(project.get('errorMessage'))})")
    elif event == "honey-token.triggered":
        honey_token = body.get("honeyToken") if isinstance(body.get("honeyToken"), dict) else {}
        print(f"honey-token.triggered: {text(honey_token.get('name'))} from {text(honey_token.get('sourceIp'))}")
    elif event in ("secrets.change-request.modified", "secrets.access-request.modified"):
        print(f"{event}: {text(body.get('action'))}")
    elif event == "test":
        # Sent by the "Test" button on the webhook in Project Settings > Webhooks
        print("Infisical test webhook received")
    else:
        print(f"Unhandled Infisical event: {event if isinstance(event, str) else '(none)'}")


@app.post("/webhooks/infisical")
async def infisical_webhook(
    request: Request,
    x_infisical_signature: str | None = Header(default=None),
):
    secret = os.environ.get("INFISICAL_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(status_code=500, detail="Webhook secret not configured")

    # Read the exact bytes BEFORE parsing: the signature covers the raw body only
    raw_body = await request.body()
    if not verify_infisical_signature(raw_body, x_infisical_signature, secret):
        # Also what you get when the webhook has no secret key: Infisical then sends no header
        raise HTTPException(status_code=401, detail="Invalid signature")

    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    handle_event(body)

    # Infisical waits up to 30 seconds and doesn't retry: answer fast, do slow work async
    return {"received": True}
