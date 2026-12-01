# Generated with: zerohash-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import time

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request

load_dotenv()

app = FastAPI()

# zerohash sets one security method per platform:
#  - RSA (the default): ZEROHASH_RSA_PUBLIC_KEY is the PEM "zh-public-key" your
#    zerohash representative gives you (one per environment).
#  - Shared Secret (HMAC): ZEROHASH_WEBHOOK_SECRET is the secret zerohash
#    configured for your platform.
rsa_public_key_pem = os.environ.get("ZEROHASH_RSA_PUBLIC_KEY", "")
webhook_secret = os.environ.get("ZEROHASH_WEBHOOK_SECRET", "")

# zerohash's docs suggest a window of ±5 minutes.
TOLERANCE_MS = 5 * 60 * 1000


def verify_zerohash(raw_body: bytes, headers) -> bool:
    """Verify a zerohash webhook.

    Both methods sign the RAW body with the x-zh-hook-timestamp value (UNIX
    milliseconds) appended, no delimiter:
      - RSA: x-zh-hook-rsa-signature = hex RSA-PSS (SHA-256, MGF1-SHA256).
      - Shared Secret: x-zh-hook-signature = hex HMAC-SHA256(secret, payload + timestamp).
    The legacy -256 headers sign the payload alone and will be phased out.
    """
    timestamp = headers.get("x-zh-hook-timestamp")
    if not timestamp or not timestamp.isdigit():
        return False
    if abs(int(time.time() * 1000) - int(timestamp)) > TOLERANCE_MS:
        return False

    signed_message = raw_body + timestamp.encode("utf-8")

    rsa_signature = headers.get("x-zh-hook-rsa-signature")
    if rsa_signature and rsa_public_key_pem:
        try:
            public_key = serialization.load_pem_public_key(rsa_public_key_pem.encode("utf-8"))
            public_key.verify(
                bytes.fromhex(rsa_signature),
                signed_message,
                padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.AUTO),
                hashes.SHA256(),
            )
            return True
        except (InvalidSignature, ValueError):
            return False

    hmac_signature = headers.get("x-zh-hook-signature")
    if hmac_signature and webhook_secret:
        expected = hmac.new(
            webhook_secret.encode("utf-8"), signed_message, hashlib.sha256
        ).hexdigest()
        return hmac.compare_digest(expected, hmac_signature)

    return False


@app.post("/webhooks/zerohash")
async def zerohash_webhook(request: Request):
    # Read the RAW body for signature verification (do not parse JSON first).
    raw_body = await request.body()

    if not request.headers.get("x-zh-hook-rsa-signature") and not request.headers.get(
        "x-zh-hook-signature"
    ):
        raise HTTPException(status_code=400, detail="Missing zerohash signature header")

    if not verify_zerohash(raw_body, request.headers):
        raise HTTPException(status_code=400, detail="Invalid signature")

    # The payload type travels in a header; bodies don't carry it.
    payload_type = request.headers.get("x-zh-hook-payload-type")
    # zerohash provides this ID for idempotency checks.
    notification_id = request.headers.get("x-zh-hook-notification-id")
    data = json.loads(raw_body)

    # Your code: skip notification_id if you've already processed it.
    if payload_type == "trade.status_changed":
        print(f"Trade {data.get('trade_id')} state: {data.get('trade_state')}")
        # Your code: accepted, active or terminated (settled).

    elif payload_type == "payment_status_changed":
        # ACH and RTP bodies use transaction_id and payment_status;
        # blockchain payment bodies use payment_id and status.
        payment = data.get("transaction_id") or data.get("payment_id")
        status = data.get("payment_status") or data.get("status")
        print(f"Payment {payment} status: {status}")
        # Your code: update the payment's state.

    elif payload_type == "participant_status_changed":
        print(f"Participant {data.get('participant_code')}: {data.get('participant_status')}")
        # Your code: enable or restrict the customer.

    elif payload_type == "account_balance.changed":
        print(f"Balance: {data.get('asset')} {data.get('account_type')} = {data.get('balance')}")
        # Your code: reconcile the account balance.

    else:
        print(f"Unhandled payload type: {payload_type} ({notification_id})")

    # Return 200 to acknowledge receipt.
    return {"received": True}


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
