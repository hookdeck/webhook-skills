# Generated with: refgrow-webhooks skill
# https://github.com/hookdeck/webhook-skills

import hashlib
import hmac
import json
import logging
import os
import re

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request

load_dotenv()

logger = logging.getLogger("refgrow-webhooks")
app = FastAPI()


def _as_dict(value):
    """A nested JSON object, or {} when the field is missing or another type."""
    return value if isinstance(value, dict) else {}


# Refgrow signs the raw request body:
#   X-Refgrow-Signature: "sha256=" + lowercase hex HMAC-SHA256 of the raw body
# The key is the webhook's secret, used as a plain string.
# https://refgrow.com/docs/webhooks
def verify_refgrow(raw_body: bytes, signature_header, secret: str) -> bool:
    if not secret or not signature_header:
        return False
    match = re.fullmatch(r"sha256=([0-9a-fA-F]{64})", signature_header)
    if not match:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
    return hmac.compare_digest(bytes.fromhex(match.group(1)), expected)


async def verified_body(request: Request) -> bytes:
    """Dependency: read the raw body and verify it before any JSON parsing."""
    secret = os.getenv("REFGROW_WEBHOOK_SECRET", "")
    if not secret:
        logger.error("REFGROW_WEBHOOK_SECRET is not set")
        raise HTTPException(status_code=500, detail="Webhook secret not configured")

    raw_body = await request.body()
    if not verify_refgrow(raw_body, request.headers.get("x-refgrow-signature"), secret):
        logger.error("Refgrow webhook signature verification failed")
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


@app.post("/webhooks/refgrow")
async def refgrow_webhook(raw_body: bytes = Depends(verified_body)):
    try:
        payload = json.loads(raw_body)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Invalid payload")

    name = payload.get("event")
    affiliate = _as_dict(payload.get("affiliate"))
    conversion = _as_dict(payload.get("conversion"))
    payout = _as_dict(payload.get("payout"))
    referral = _as_dict(payload.get("referral"))
    referrer = _as_dict(payload.get("referrer"))

    if name in ("conversion.created", "conversion.updated"):
        logger.info(
            "Conversion %s (%s): %s, commission %s for partner %s",
            conversion.get("id"), name, conversion.get("amount"),
            conversion.get("commission_amount"), referrer.get("id"),
        )
    elif name in ("affiliate.created", "affiliate.updated"):
        logger.info("Partner %s (%s): %s", affiliate.get("id"), name, affiliate.get("email") or affiliate.get("user_email"))
    elif name == "referral.created":
        logger.info("Referral %s for partner %s", referral.get("id"), referral.get("affiliate_id"))
    elif name == "payout.created":
        logger.info("Payout %s: %s to partner %s", payout.get("id"), payout.get("amount"), affiliate.get("id"))
    elif name == "test":
        logger.info("Test event received")
    else:
        logger.info("Unhandled event: %s", name)

    return {"received": True}
