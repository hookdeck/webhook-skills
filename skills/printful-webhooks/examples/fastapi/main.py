# Generated with: printful-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# x-pf-webhook-signature is the hex HMAC-SHA256 digest: 64 hex characters
SIG_RE = re.compile(r"[0-9a-fA-F]{64}")
# Printful returns secret_key as a hex string (an even number of hex characters)
HEX_KEY_RE = re.compile(r"(?:[0-9a-fA-F]{2})+")


def is_hex_secret(secret_hex: Optional[str]) -> bool:
    """Is the configured secret a usable hex string?"""
    return bool(secret_hex) and HEX_KEY_RE.fullmatch(secret_hex) is not None


def verify_printful_signature(
    raw_body: bytes, signature: Optional[str], secret_hex: Optional[str]
) -> bool:
    """Verify a Printful API v2 webhook signature.

    hex(HMAC-SHA256(key = hex-decoded secret_key, msg = raw body bytes))
    """
    if not signature or not SIG_RE.fullmatch(signature):
        return False
    if not is_hex_secret(secret_hex):
        return False

    # The HMAC key is the decoded bytes, NOT the hex text
    key = bytes.fromhex(secret_hex)
    expected = hmac.new(key, raw_body, hashlib.sha256).digest()
    # Compare bytes in constant time (decoding also makes hex case irrelevant)
    return hmac.compare_digest(expected, bytes.fromhex(signature))


@app.post("/webhooks/printful")
async def printful_webhook(request: Request):
    secret = os.environ.get("PRINTFUL_WEBHOOK_SECRET")
    if not is_hex_secret(secret):
        print("PRINTFUL_WEBHOOK_SECRET is not set or is not a hex string")
        return JSONResponse({"error": "Webhook secret not configured"}, status_code=500)

    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("x-pf-webhook-signature")

    # Verify the signature before trusting the payload
    if not verify_printful_signature(raw_body, signature, secret):
        print("Printful webhook signature verification failed")
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    # Parse only after verification
    try:
        event = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(event, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    event_type = event.get("type")
    data = event.get("data")
    # Identifies which webhook configuration sent the event (not secret, not signed)
    public_key = request.headers.get("x-pf-webhook-public-key")
    print(
        f"Received {event_type} for store {event.get('store_id')} "
        f"(retries {event.get('retries')}, config {public_key})"
    )

    payload = data if isinstance(data, dict) else {}
    order = payload.get("order") or {}
    shipment = payload.get("shipment") or {}

    if event_type == "order_created":
        print(f"Order {order.get('id')} created (status {order.get('status')})")
    elif event_type == "order_updated":
        print(f"Order {order.get('id')} updated (status {order.get('status')})")
    elif event_type == "order_failed":
        print(f"Order {order.get('id')} failed: {payload.get('reason')}")
    elif event_type == "shipment_sent":
        print(
            f"Shipment {shipment.get('id')} for order {order.get('id')} sent, "
            f"tracking {shipment.get('tracking_number')}"
        )
    elif event_type == "catalog_stock_updated":
        # data is a list of { catalog_product_id, catalog_variant_id, techniques, availability }
        for change in data if isinstance(data, list) else []:
            if isinstance(change, dict):
                print(
                    f"Variant {change.get('catalog_variant_id')} of product "
                    f"{change.get('catalog_product_id')}: {change.get('availability')}"
                )
    else:
        # order_canceled, shipment_delivered, shipment_returned, ... and anything new
        print(f"Unhandled event type: {event_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
