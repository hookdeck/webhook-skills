# Generated with: juro-webhooks skill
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

# `signature: sha256 <hex>`: the prefix, one space, then 64 lowercase hex characters
SIG_RE = re.compile(r"sha256 ([0-9a-f]{64})")


def verify_juro_signature(
    raw_body: bytes, signature_header: Optional[str], secret: Optional[str]
) -> bool:
    """Verify a Juro webhook signature.

    signature = "sha256 " + hex(HMAC-SHA256(secret_key, raw body))
    """
    match = SIG_RE.fullmatch(signature_header or "")
    if not match or not secret:
        return False

    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    # Compare bytes in constant time. Both are 64 ASCII characters here.
    return hmac.compare_digest(expected.encode("ascii"), match.group(1).encode("ascii"))


@app.post("/webhooks/juro")
async def juro_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("signature")

    # Verify the signature before trusting the payload
    if not verify_juro_signature(raw_body, signature, os.environ.get("JURO_WEBHOOK_SECRET")):
        print("Juro webhook signature verification failed")
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    # Parse only after verification
    try:
        payload = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(payload, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    # `event` is an object; its `type` is the event name. `contract` is the contract object.
    event = payload.get("event") if isinstance(payload.get("event"), dict) else {}
    contract = payload.get("contract") if isinstance(payload.get("contract"), dict) else {}
    event_type = event.get("type")
    contract_id = contract.get("id")
    print(f"Received Juro {event_type} for contract {contract_id} ({contract.get('name')})")

    if event_type == "contract.created":
        # A contract instance has been generated: create the matching record
        template = contract.get("template") or {}
        print(f"Contract created from template {template.get('name')}")
    elif event_type == "contract.signed":
        # A contract instance was signed: check contract.status to see if it is fully signed
        print(f"Contract signed, status {contract.get('status')}")
    elif event_type == "contract.approval_requested":
        # An approval request was sent out by email
        print(f"Approval requested for contract {contract_id}")
    elif event_type == "contract.approval_process_finished":
        # Everyone has approved the contract
        print(f"Contract {contract_id} fully approved")
    else:
        # contract.commented, contract.deleted, contract.pdf_generated, ... and anything new
        print(f"Unhandled Juro event type: {event_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
