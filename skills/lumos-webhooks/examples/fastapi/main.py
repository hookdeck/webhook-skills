# Generated with: lumos-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request, Response

load_dotenv()

app = FastAPI()


def safe_equal(a: str, b: str) -> bool:
    """Constant-time comparison. Encode both sides to bytes: compare_digest raises
    TypeError on a non-ASCII str."""
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def verify_lumos_signature(raw_body: bytes, header, secret) -> bool:
    """Verify X-Lumos-Webhook-Signature: `ts=<unix ms>,sig:v1=<hex>[,sig:v1=<hex>...]`.
    Scheme v1 is the hex HMAC-SHA256 of `{ts}:{body as compact JSON}`, keyed with the
    webhook's signing secret. Lumos signs the compact form, so re-serialise the body the
    way its sample does. A match on any sig:v1 value passes."""
    if not secret or not header:
        return False
    ts_part, *sig_parts = header.split(",")
    if not ts_part.startswith("ts=") or not ts_part[3:].isdigit():
        return False
    signatures = [p[len("sig:v1="):] for p in sig_parts if p.startswith("sig:v1=")]
    if not signatures:
        return False
    try:
        compact = json.dumps(json.loads(raw_body), separators=(",", ":"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        return False
    expected = hmac.new(
        secret.encode("utf-8"), f"{ts_part[3:]}:{compact}".encode("utf-8"), hashlib.sha256
    ).hexdigest()
    return any(safe_equal(sig, expected) for sig in signatures)


def verify_lumos_request(headers, header_name=None, secret=None) -> bool:
    """Optional custom header you add to the webhook in Lumos (for example an API key).
    The header name is yours to choose (LUMOS_WEBHOOK_HEADER, default Authorization)
    and the WHOLE value is compared with LUMOS_WEBHOOK_SECRET. No "Bearer " prefix is
    stripped or parsed."""
    header_name = header_name or os.environ.get("LUMOS_WEBHOOK_HEADER") or "Authorization"
    secret = secret if secret is not None else os.environ.get("LUMOS_WEBHOOK_SECRET")
    if not secret:
        return False  # never accept when unconfigured
    received = headers.get(header_name)  # Starlette headers are case-insensitive
    return bool(received) and safe_equal(received, secret)


def authenticate(headers, raw_body: bytes) -> bool:
    """Every configured check must pass, and at least one must be configured:
    LUMOS_WEBHOOK_SIGNING_SECRET (the signature) and/or LUMOS_WEBHOOK_SECRET (the header)."""
    signing_secret = os.environ.get("LUMOS_WEBHOOK_SIGNING_SECRET")
    header_secret = os.environ.get("LUMOS_WEBHOOK_SECRET")
    if not signing_secret and not header_secret:
        return False
    if signing_secret and not verify_lumos_signature(
        raw_body, headers.get("x-lumos-webhook-signature"), signing_secret
    ):
        return False
    if header_secret and not verify_lumos_request(headers):
        return False
    return True


def handle_webhook(payload: dict) -> None:
    event = payload.get("event")
    if isinstance(event, dict):
        # SIEM webhook: one activity-log entry, type in event.event_type.
        event_type = event.get("event_type")
        if event_type in ("APP_STORE_APPROVE_ACCESS_REQUEST", "USER_OFFBOARDING_COMPLETE"):
            print(f"Lumos {event_type} ({event.get('event_hash')})")
            # Your code: deduplicate on event_hash, then act on the entry
        else:
            print(f"Ignoring Lumos {event_type}")
        return
    # Provisioning or Deprovisioning webhook: no event name; each webhook has one type.
    user = payload.get("target_user")
    email = user.get("email") if isinstance(user, dict) else None
    application = payload.get("application")
    app_id = application.get("app_id") if isinstance(application, dict) else None
    permissions = payload.get("permissions")
    count = len(permissions) if isinstance(permissions, list) else 0
    print(f"Lumos access change for {email or 'unknown user'} on {app_id or 'unknown app'}: {count} permission(s)")
    # Your code: grant or remove the listed permissions (or queue the work)


@app.post("/webhooks/lumos")
async def lumos_webhook(request: Request):
    # Read the raw body so any content type is accepted, and authenticate before parsing.
    raw_body = await request.body()
    if not authenticate(request.headers, raw_body):
        raise HTTPException(status_code=401, detail="Invalid Lumos signature or webhook header")

    try:
        payload = json.loads(raw_body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Expected a JSON object")

    try:
        handle_webhook(payload)
    except Exception as err:  # noqa: BLE001
        print(f"Error handling Lumos webhook: {err}")
        raise HTTPException(status_code=500, detail="Handler error")

    # Provisioning and Deprovisioning webhooks count as successful only on a 204 or a
    # JSON `response` value; SIEM webhooks accept any 2xx. 204 works for all three.
    return Response(status_code=204)


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
