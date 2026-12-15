# Generated with: ghost-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Query, Request

load_dotenv()

app = FastAPI()

# X-Ghost-Signature: "sha256=<64 lowercase hex chars>, t=<epoch ms>"
SIGNATURE_FORMAT = re.compile(r"sha256=([0-9a-f]{64}), t=([0-9]+)", re.ASCII)
EVENT_FORMAT = re.compile(r"[a-z]+(\.[a-z]+)+", re.ASCII)


def verify_ghost_signature(raw_body: bytes, signature_header: str | None, secret: str) -> bool:
    """Verify a Ghost webhook signature.

    Ghost signs the raw body with the millisecond timestamp appended directly after it
    (no separator): hex(HMAC-SHA256(secret, raw_body + t)). The secret is used as UTF-8.
    """
    if not signature_header:
        return False
    # Check the exact format first; fullmatch rejects a trailing newline or extra parts
    match = SIGNATURE_FORMAT.fullmatch(signature_header)
    if not match:
        return False
    signature, timestamp = match.group(1), match.group(2)
    expected = hmac.new(secret.encode("utf-8"), raw_body + timestamp.encode("ascii"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature.encode("ascii"), expected.encode("ascii"))


def event_name(body: dict[str, Any], query_event: str | None) -> str | None:
    """Ghost 6.45+ puts the event in the body's top-level `event` field, which is signed.

    Older Ghost versions send no event name, so register one target URL per event, e.g.
    /webhooks/ghost?event=post.published (the query string is not signed).
    """
    body_event = body.get("event")
    if isinstance(body_event, str) and EVENT_FORMAT.fullmatch(body_event):
        return body_event
    if query_event and EVENT_FORMAT.fullmatch(query_event):
        return query_event
    return None


def text(value: Any) -> str:
    return value if isinstance(value, str) else "unknown"


def resource_of(body: dict[str, Any], event: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """The body is keyed by resource: {"post": {"current": ..., "previous": ...}}, ..."""
    wrapper = body.get(event.split(".")[0])
    wrapper = wrapper if isinstance(wrapper, dict) else {}
    current = wrapper.get("current") if isinstance(wrapper.get("current"), dict) else {}
    previous = wrapper.get("previous") if isinstance(wrapper.get("previous"), dict) else {}
    return current, previous


def handle_event(event: str | None, body: dict[str, Any]) -> None:
    """Every field of the body is untrusted: read through type checks, never assume a shape."""
    if event is None:
        resource = next((key for key in ("post", "page", "member", "tag") if isinstance(body.get(key), dict)), "unknown")
        print(f"Ghost webhook without an event name (resource: {resource}); add ?event=<event> to its target URL")
        return
    current, previous = resource_of(body, event)
    if event in ("post.published", "post.added", "page.published"):
        print(f'{event}: "{text(current.get("title"))}" {text(current.get("url"))}')
    elif event in ("post.deleted", "page.deleted"):
        # On delete events, current is empty and previous holds the deleted resource
        print(f'{event}: {text(previous.get("id"))} "{text(previous.get("title"))}"')
    elif event in ("member.added", "member.edited"):
        print(f"{event}: {text(current.get('email'))} ({text(current.get('status'))})")
    elif event == "member.deleted":
        print(f"member.deleted: {text(previous.get('email'))}")
    elif event == "site.changed":
        # Fires on any content or settings change: a good trigger for static site rebuilds
        print("site.changed: rebuild the site")
    else:
        print(f"Unhandled Ghost event: {event}")


@app.post("/webhooks/ghost")
async def ghost_webhook(
    request: Request,
    x_ghost_signature: str | None = Header(default=None),
    event: str | None = Query(default=None),
):
    secret = os.environ.get("GHOST_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(status_code=500, detail="Webhook secret not configured")

    # Read the exact bytes BEFORE parsing: the signature covers the raw body (plus timestamp)
    raw_body = await request.body()
    if not verify_ghost_signature(raw_body, x_ghost_signature, secret):
        # Also what you get when the webhook has no secret: Ghost then sends no header
        raise HTTPException(status_code=401, detail="Invalid signature")

    try:
        body = json.loads(raw_body)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")

    handle_event(event_name(body, event), body)

    # Ghost gives up after a 2-second request timeout: answer fast, do slow work async
    return {"received": True}
