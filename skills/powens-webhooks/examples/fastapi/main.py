# Generated with: powens-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import hashlib
import hmac
import json
import os
import re
from typing import Any
from urllib.parse import urlsplit

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request

load_dotenv()

app = FastAPI()

# BI-Signature is the standard (padded) base64 of a 32-byte digest: 43 characters plus "="
SIGNATURE_FORMAT = re.compile(r"[A-Za-z0-9+/]{43}=", re.ASCII)
# BI-Signature-Date is a UTC ISO 8601 datetime, e.g. 2022-06-27T11:08:52.577831Z
DATE_FORMAT = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?(?:Z|[+-][0-9]{2}:?[0-9]{2})?", re.ASCII
)


def signed_path_from_url(webhook_url: str | None) -> str | None:
    """The path Powens signs: the path of the webhook URL you registered, without the query string.
    It comes from configuration (POWENS_WEBHOOK_URL), NOT from the incoming request: proxies,
    tunnels and Hookdeck change the path your server sees."""
    if not webhook_url:
        return None
    parts = urlsplit(webhook_url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return None
    return parts.path or "/"


def verify_powens_signature(
    raw_body: bytes, signature: str | None, date: str | None, path: str, secret: str
) -> tuple[bool, str | None]:
    """Verify a Powens webhook sent through an auth provider of type hmac_signature.

    BI-Signature = base64(HMAC-SHA256(secret_key, "POST." + <path> + "." + <BI-Signature-Date> + "." + <raw body>))
    Returns (valid, error).
    """
    if not signature or not SIGNATURE_FORMAT.fullmatch(signature):
        return False, "Missing or malformed BI-Signature"
    if not date or not DATE_FORMAT.fullmatch(date):
        return False, "Missing or malformed BI-Signature-Date"
    message = f"POST.{path}.{date}.".encode("utf-8") + raw_body
    expected = base64.b64encode(hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest())
    if not hmac.compare_digest(signature.encode("ascii"), expected):
        return False, "Signature mismatch"
    return True, None


async def verified_body(
    request: Request,
    bi_signature: str | None = Header(default=None),
    bi_signature_date: str | None = Header(default=None),
) -> bytes:
    """Dependency: read the raw bytes and reject the request unless the signature is valid."""
    secret = os.environ.get("POWENS_WEBHOOK_SECRET")
    path = signed_path_from_url(os.environ.get("POWENS_WEBHOOK_URL"))
    if not secret or not path:
        raise HTTPException(status_code=500, detail="Webhook verification not configured")
    # Read the exact bytes BEFORE parsing: the signature covers the raw body
    raw_body = await request.body()
    valid, error = verify_powens_signature(raw_body, bi_signature, bi_signature_date, path, secret)
    if not valid:
        print(f"Powens webhook verification failed: {error}")
        raise HTTPException(status_code=401, detail="Invalid signature")
    return raw_body


def text(value: Any) -> str:
    if isinstance(value, bool):
        return "unknown"
    return str(value) if isinstance(value, (str, int, float)) else "unknown"


def handle_event(body: dict[str, Any]) -> None:
    """The body is the event's data and does NOT name the event: Powens knows it from the webhook
    registration. Several events share a shape (CONNECTION_SYNCED and ACCOUNTS_FETCHED both send
    {user, connection}), so register a separate URL per event if you must tell them apart.
    Every field is untrusted."""
    connection, user = body.get("connection"), body.get("user")
    if isinstance(connection, dict) and isinstance(user, dict):
        accounts = connection.get("accounts")
        count = len(accounts) if isinstance(accounts, list) else 0
        print(
            f"Connection {text(connection.get('id'))} of user {text(user.get('id'))}: "
            f"{count} account(s) (CONNECTION_SYNCED / ACCOUNTS_FETCHED)"
        )
    elif "id_connection" in body and "balance" in body:
        print(f"Bank account {text(body.get('id'))} of connection {text(body.get('id_connection'))} (ACCOUNT_* event)")
    elif "id_connector" in body and "id_user" in body:
        print(f"Connection {text(body.get('id'))} of user {text(body.get('id_user'))} (e.g. CONNECTION_DELETED)")
    else:
        print(f"Powens webhook data with keys: {', '.join(list(body)[:10])}")


@app.post("/webhooks/powens")
async def powens_webhook(raw_body: bytes = Depends(verified_body)):
    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    # id_webhook_data identifies this webhook payload uniquely: use it as the idempotency key
    print(f"Powens webhook data {text(body.get('id_webhook_data'))}")
    handle_event(body)

    # Any 2XX acknowledges the data; otherwise Powens keeps retrying
    return {"received": True}
