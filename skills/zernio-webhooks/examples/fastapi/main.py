# Generated with: zernio-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import binascii
import hashlib
import hmac
import json
import os
import time
from typing import Mapping, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request

load_dotenv()

app = FastAPI()

# Events already handled. Use a database or cache with a unique index in production.
processed_events: set = set()


def v2_signing_key(secret: str) -> bytes:
    """The HMAC key of a v2 webhook: the base64-decoded bytes after `whsec_`.

    A secret you chose yourself that is not `whsec_` + base64 is used as text.
    """
    if secret.startswith("whsec_"):
        encoded = secret[len("whsec_"):]
        try:
            return base64.b64decode(encoded + "=" * (-len(encoded) % 4), validate=True)
        except (binascii.Error, ValueError):
            pass  # not base64: the whole secret is the key
    return secret.encode("utf-8")


def verify_v2_signature(raw_body: bytes, headers: Mapping[str, str], secret: str) -> bool:
    """v2 webhooks (Standard Webhooks): `webhook-signature` holds `v1,<base64>` entries.

    Each one is the HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{raw body}`. The `v1` there
    is the Standard Webhooks signature version, not the Zernio API version.
    """
    event_id = headers.get("webhook-id")
    timestamp = headers.get("webhook-timestamp")
    key = v2_signing_key(secret)
    if not event_id or not timestamp or not key:
        return False

    signed_content = f"{event_id}.{timestamp}.".encode("utf-8") + raw_body
    expected = base64.b64encode(hmac.new(key, signed_content, hashlib.sha256).digest())
    return any(
        entry.startswith("v1,") and hmac.compare_digest(entry[3:].encode("utf-8"), expected)
        for entry in headers.get("webhook-signature", "").split(" ")
    )


def v1_signature_header(headers: Mapping[str, str]) -> Optional[str]:
    return headers.get("x-zernio-signature") or headers.get("x-late-signature")


def verify_v1_signature(raw_body: bytes, headers: Mapping[str, str], secret: str) -> bool:
    """v1 webhooks: X-Zernio-Signature is the lowercase hex HMAC-SHA256 of the raw body.

    The key is the secret as text. X-Late-Signature is a legacy alias.
    """
    signature = v1_signature_header(headers)
    if not signature:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature.encode("utf-8"), expected.encode("utf-8"))


def has_signature(headers: Mapping[str, str]) -> bool:
    return bool(headers.get("webhook-signature") or v1_signature_header(headers))


def verify_zernio_webhook(raw_body: bytes, headers: Mapping[str, str], secret: Optional[str]) -> bool:
    """Verify a Zernio webhook of either format. `headers` has lowercase names."""
    if not secret:
        return False
    if headers.get("webhook-signature"):
        return verify_v2_signature(raw_body, headers, secret)
    return verify_v1_signature(raw_body, headers, secret)


def is_timestamp_fresh(headers: Mapping[str, str]) -> bool:
    """Optional replay protection for v2 webhooks, OFF by default.

    Hookdeck retries and replays resend the original webhook-timestamp, so a fixed window would
    reject them. Set ZERNIO_WEBHOOK_TOLERANCE_SECONDS (Zernio's docs use 300) to opt in.
    """
    tolerance = os.environ.get("ZERNIO_WEBHOOK_TOLERANCE_SECONDS") or "0"
    if not tolerance.isdecimal():
        print("ZERNIO_WEBHOOK_TOLERANCE_SECONDS is not a whole number; timestamp check is off")
        return True
    if int(tolerance) == 0 or not headers.get("webhook-signature"):
        return True
    timestamp = headers.get("webhook-timestamp", "")
    return timestamp.isdecimal() and abs(time.time() - int(timestamp)) <= int(tolerance)


def is_about_one_target(event_type: str, data: dict) -> bool:
    """post.platform.* and post.tiktok.url_resolved name one platform entry in data.legId."""
    return event_type.startswith("post.platform.") or bool(data.get("legId"))


def v2_account_id(event_type: str, data: dict, targets: list) -> Optional[str]:
    """The connected account a v2 event is about. A few events name it elsewhere in `data`."""
    resource = data.get("object") or {}
    if event_type.startswith(("account.", "whatsapp.account.")):
        return resource.get("id")
    if is_about_one_target(event_type, data):
        return targets[0]["account_id"] if targets else None
    if event_type in ("comment.received", "comment.updated"):
        # a comment id is `{accountId}:{platformPostId}:{platformCommentId}`
        return resource.get("id", "").split(":")[0]
    account = data.get("account") or {}
    return account.get("id") or data.get("accountId") or resource.get("accountId")


def v2_targets(event_type: str, data: dict) -> list:
    """The platform entries of a v2 post event; other events have no such list."""
    if not event_type.startswith("post."):
        return []
    return [
        {
            "platform": target.get("platform"),
            "account_id": target.get("accountId"),
            "url": target.get("platformPostUrl"),
            "error": (target.get("error") or {}).get("message"),
            "error_category": (target.get("error") or {}).get("category"),
        }
        for target in (data.get("object") or {}).get("platforms") or []
        if not is_about_one_target(event_type, data) or target.get("id") == data.get("legId")
    ]


def read_v2_event(payload: dict) -> dict:
    """v2: the resource is in `data.object`, and fields only the event knows sit beside it."""
    data = payload.get("data") or {}
    resource = data.get("object") or {}
    account = data.get("account") or {}
    targets = v2_targets(payload["type"], data)

    return {
        "id": payload["id"],
        "type": payload["type"],
        "truncated": payload.get("dataTruncated") is True,
        "object_id": resource.get("id"),
        "scheduled_for": resource.get("scheduledFor"),
        "targets": targets,
        "account_id": v2_account_id(payload["type"], data, targets),
        "platform": resource.get("platform") or account.get("platform"),
        "username": resource.get("username"),
        "text": resource.get("message"),
        "reason": data.get("reason") or {},
    }


def read_v1_event(payload: dict) -> dict:
    """v1: each event has its own top-level objects (`post`, `message`, `comment`, `account`)."""
    post = payload.get("post") or {}
    account = payload.get("account") or {}
    # `message` and `platform` are objects on the events below and strings on a few others
    message = payload.get("message") if isinstance(payload.get("message"), dict) else {}
    target = payload.get("platform") if isinstance(payload.get("platform"), dict) else None
    inbox_item = payload.get("comment") or message
    targets = (
        [{**target, "platform": target.get("name"), "accountId": account.get("accountId")}]
        if target
        else post.get("platforms") or []
    )

    return {
        "id": payload["id"],
        "type": payload["event"],
        "truncated": payload.get("truncated") is True,
        "object_id": (inbox_item or post).get("id") or account.get("accountId"),
        "scheduled_for": post.get("scheduledFor"),
        "targets": [
            {
                "platform": target.get("platform"),
                "account_id": target.get("accountId"),
                "url": target.get("publishedUrl"),
                "error": target.get("error"),
                "error_category": target.get("errorCategory"),
            }
            for target in targets
        ],
        "account_id": account.get("accountId"),
        "platform": (inbox_item or account).get("platform"),
        "username": account.get("username"),
        "text": inbox_item.get("text"),
        "reason": (
            {"type": account["disconnectionType"], "message": account.get("reason")}
            if account.get("disconnectionType")
            else {}
        ),
    }


def read_event(payload: dict) -> dict:
    """Read a payload of either format into one shape."""
    return read_v2_event(payload) if payload.get("apiVersion") == 2 else read_v1_event(payload)


def dedupe_key(event_id: str) -> str:
    """The same event has the id `3f0c1c2e-6c4a-...` in v1 and `evt_3f0c1c2e6c4a...` in v2.

    One key for both keeps it from being handled twice while you run both webhooks.
    """
    return event_id.replace("evt_", "", 1).replace("-", "")


@app.post("/webhooks/zernio")
async def zernio_webhook(request: Request):
    # Raw body is required for signature verification
    raw_body = await request.body()

    if not has_signature(request.headers):
        raise HTTPException(status_code=401, detail="No signature provided")

    if not verify_zernio_webhook(raw_body, request.headers, os.environ.get("ZERNIO_WEBHOOK_SECRET")):
        raise HTTPException(status_code=400, detail="Invalid signature")

    if not is_timestamp_fresh(request.headers):
        raise HTTPException(status_code=400, detail="Timestamp outside the tolerance")

    # Parse the payload after verification
    try:
        event = read_event(json.loads(raw_body))
    except (json.JSONDecodeError, KeyError):
        raise HTTPException(status_code=400, detail="Invalid JSON")

    # Zernio delivers at least once, and the event id is stable across retries
    key = dedupe_key(event["id"])
    if key in processed_events:
        return {"received": True, "duplicate": True}
    processed_events.add(key)

    event_type = event["type"]
    target = event["targets"][0] if event["targets"] else {}

    print(f"Received {event_type} event (id: {event['id']})")

    if event["truncated"]:
        print(f"{event_type} arrived shortened: fetch {event['object_id']} from the API")
        # TODO: Fetch the full resource before you use fields other than ids

    if event_type == "webhook.test":
        print("Test event received")

    elif event_type == "post.scheduled":
        print(f"Post {event['object_id']} scheduled for {event['scheduled_for']}")

    elif event_type == "post.published":
        print(f"Post {event['object_id']} published")
        # TODO: Store targets[]["url"], notify the author, etc.

    elif event_type == "post.partial":
        print(f"Post {event['object_id']} published on some platforms only")
        # TODO: Retry the failed targets

    elif event_type == "post.failed":
        print(f"Post {event['object_id']} failed on every platform")
        # TODO: Alert the author, inspect targets[]["error_category"]

    elif event_type == "post.platform.published":
        print(f"Post {event['object_id']} published on {target.get('platform')}")

    elif event_type == "post.platform.failed":
        print(f"Post {event['object_id']} failed on {target.get('platform')}: {target.get('error')}")

    elif event_type == "message.received":
        print(f"Message on {event['platform']}: {event['text']}")
        # TODO: Route to support, reply via the inbox API

    elif event_type == "comment.received":
        print(f"Comment received on account {event['account_id']}: {event['text']}")

    elif event_type == "account.connected":
        print(f"Account connected: {event['platform']} @{event['username']}")

    elif event_type == "account.disconnected":
        print(f"Account disconnected ({event['reason'].get('type')}): {event['reason'].get('message')}")
        # TODO: Prompt the user to reconnect

    else:
        print(f"Unhandled event: {event_type}")

    # Return 2xx within 5 seconds; do heavy work in the background
    return {"received": True}


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
