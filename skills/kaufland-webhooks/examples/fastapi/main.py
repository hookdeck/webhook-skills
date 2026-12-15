# Generated with: kaufland-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import PlainTextResponse

load_dotenv()

app = FastAPI()

# Shop-Signature is a hex SHA-256 HMAC: 64 lowercase hex characters
SIGNATURE_FORMAT = re.compile(r"[0-9a-f]{64}", re.ASCII)
# Shop-Timestamp is a Unix timestamp in seconds: digits only, checked before it is used
TIMESTAMP_FORMAT = re.compile(r"[0-9]{1,12}", re.ASCII)

ORDER_EVENTS = {"order_new", "order_unit_new", "order_unit_status_changed"}
RETURN_EVENTS = {"return_new", "return_status_changed", "return_unit_status_changed"}
UNIT_EVENTS = {
    "item_unit_new",
    "item_unit_changed",
    "item_unit_deleted",
    "item_unit_out_of_stock",
    "item_unit_live",
    "item_unit_not_live",
}


def sign_kaufland_request(method: str, uri: str, body: bytes, timestamp: str | int, secret_key: str) -> str:
    """Kaufland's request-signing function (the same one used to sign Seller API calls):
    hex HMAC-SHA256(secret key, method + "\\n" + URI + "\\n" + body + "\\n" + timestamp)."""
    message = f"{method}\n{uri}\n".encode("utf-8") + body + f"\n{timestamp}".encode("ascii")
    return hmac.new(secret_key.encode("utf-8"), message, hashlib.sha256).hexdigest()


def verify_kaufland_notification(
    raw_body: bytes, signature: str | None, timestamp: str | None, callback_url: str, secret_key: str
) -> tuple[bool, str | None]:
    """Kaufland signs a push notification like an API request: method POST, the callback URL
    exactly as registered, the raw body and the Shop-Timestamp header. Returns (valid, error)."""
    if not signature or not SIGNATURE_FORMAT.fullmatch(signature):
        return False, "Missing or malformed Shop-Signature"
    if not timestamp or not TIMESTAMP_FORMAT.fullmatch(timestamp):
        return False, "Missing or malformed Shop-Timestamp"
    expected = sign_kaufland_request("POST", callback_url, raw_body, timestamp, secret_key)
    if not hmac.compare_digest(signature.encode("ascii"), expected.encode("ascii")):
        return False, "Signature mismatch"
    return True, None


@app.get("/webhooks/kaufland")
async def kaufland_subscription_check(request: Request):
    """Kaufland sends GET ?mode=subscribe&challenge=<random> when you subscribe or change a
    subscription, and expects a body containing only the challenge."""
    params = request.query_params
    challenge = params.get("challenge")
    if params.get("mode") != "subscribe" or not challenge or len(params.getlist("challenge")) != 1:
        raise HTTPException(status_code=400, detail="Bad request")
    return PlainTextResponse(challenge, headers={"X-Content-Type-Options": "nosniff"})


async def verified_body(
    request: Request,
    shop_signature: str | None = Header(default=None),
    shop_timestamp: str | None = Header(default=None),
) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    secret_key = os.environ.get("KAUFLAND_SECRET_KEY")
    # The callback URL comes from configuration, NOT from request.url or Host / X-Forwarded-* headers:
    # proxies and tunnels rewrite those, and the signed URL is the one registered with Kaufland
    callback_url = os.environ.get("KAUFLAND_CALLBACK_URL")
    if not secret_key or not callback_url:
        raise HTTPException(status_code=500, detail="Webhook verification not configured")
    # Read the exact bytes BEFORE parsing: the signature covers the raw body
    raw_body = await request.body()
    valid, error = verify_kaufland_notification(raw_body, shop_signature, shop_timestamp, callback_url, secret_key)
    if not valid:
        print(f"Kaufland notification verification failed: {error}")
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def text(value: Any) -> str:
    if isinstance(value, bool):
        return "unknown"
    return str(value) if isinstance(value, (str, int, float)) else "unknown"


def handle_event(body: dict[str, Any]) -> None:
    """Most notifications only say WHICH resource changed: fetch it from the Seller API afterwards.
    item_unit_* and buy_box_changed events also carry data in `payload`. Every field is untrusted."""
    event = body.get("event_name")
    payload = body.get("payload") if isinstance(body.get("payload"), dict) else {}
    if event in ORDER_EVENTS:
        print(f"{event}: fetch {text(body.get('resource'))} ({text(body.get('storefront'))})")
    elif event in RETURN_EVENTS:
        print(f"{event}: fetch {text(body.get('resource'))}")
    elif event in UNIT_EVENTS:
        print(f"{event}: unit {text(payload.get('id_unit'))} amount {text(payload.get('amount'))}")
    elif event == "buy_box_changed":
        print(f"buy_box_changed: product {text(payload.get('id_product'))} {text(payload.get('buy_box_change'))}")
    else:
        print(f"Unhandled Kaufland event: {text(event)}")


@app.post("/webhooks/kaufland")
async def kaufland_webhook(raw_body: bytes = Depends(verified_body)):
    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    # id_message is the same on every retry of an event: use it as the idempotency key
    print(f"Kaufland message {text(body.get('id_message'))}")
    handle_event(body)

    # Kaufland needs 200/201/202/204 within 5 seconds: queue slow work
    return {"received": True}
