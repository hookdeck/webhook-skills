# Generated with: zumpo-webhooks skill
# https://github.com/hookdeck/webhook-skills
import os
from typing import Any, Dict

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from zumpo import ZumpoSignatureError, construct_webhook_event

load_dotenv()

app = FastAPI()

# Event ids already handled. Use a database or cache with a unique index in production.
processed_events: set = set()


async def verified_zumpo_event(request: Request) -> Dict[str, Any]:
    """FastAPI dependency: verify a Zumpo delivery and return the parsed event.

    Checks x-zumpo-signature = hex HMAC-SHA256(secret, f"{x-zumpo-timestamp}.{raw_body}"),
    enforces a 5-minute window in both directions, then parses the JSON.
    """
    secret = os.environ.get("ZUMPO_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(status_code=500, detail="Webhook secret not configured")

    # Raw body is required: the signature covers the exact bytes Zumpo sent
    raw_body = await request.body()

    try:
        return construct_webhook_event(raw_body=raw_body, headers=request.headers, secret=secret)
    except ZumpoSignatureError as err:
        # 400, like Zumpo's own sample: a retry would fail the same way, and any
        # 4xx other than 408/429 is final, so Zumpo will not keep retrying.
        print(f"Zumpo webhook rejected: {err}")
        raise HTTPException(status_code=400, detail="Invalid signature")


def handle_zumpo_event(event: Dict[str, Any]) -> None:
    """Route a verified Zumpo event (`zumpo` payload format: {id, type, createdAt, data}).

    Every field of `data` is optional: Zumpo leaves out what the platform did not report.
    """
    event_type = event.get("type")
    data = event.get("data") or {}

    if event.get("test"):
        # Sample event from POST /v1/webhooks/test: placeholder ids, real signature
        print(f"Test sample of {event_type}")
    if event.get("truncated"):
        # Long text was shortened to fit the size limit: re-read the resource from the API
        print(f"Event {event.get('id')} was truncated; fetch the full resource from the API")

    if event_type == "webhook.test":
        # Endpoint verification request, or POST /v1/webhooks/test without `event`.
        # Not a subscribable event: just verify it and answer 2xx.
        print("Zumpo endpoint verification / test delivery")

    elif event_type == "post.scheduled":
        print(f"Post {data.get('postId')} scheduled for {data.get('scheduledFor')}")

    elif event_type == "post.published":
        print(f"Post {data.get('postId')} published (status: {data.get('status')})")
        # TODO: Mark the post live, notify the author, etc.

    elif event_type == "post.partial":
        print(f"Post {data.get('postId')} published on some platforms only")
        # TODO: Inspect the post's targets and retry the failed ones

    elif event_type == "post.failed":
        print(f"Post {data.get('postId')} failed (status: {data.get('status')})")
        # TODO: Alert the author

    elif event_type == "post.platform.published":
        print(f"Post {data.get('postId')} published on {data.get('platform')} ({data.get('platformPostId')})")

    elif event_type == "post.platform.failed":
        print(f"Post {data.get('postId')} failed on {data.get('platform')}: {data.get('errorCode')}")

    elif event_type == "comment.received":
        # Comments written by the connected account itself are delivered too.
        # Skip them before replying automatically, or you will answer yourself.
        if data.get("isOwnAccount") is True:
            print(f"Skipping own comment {data.get('platformCommentId')}")
        else:
            print(f"Comment on {data.get('platform')} from {data.get('senderDisplayName')}: {data.get('text')}")
            # TODO: Route to moderation, auto-reply, etc.

    elif event_type == "message.received":
        print(f"DM on {data.get('platform')}: {data.get('text')}")
        # TODO: Route to the inbox / support tooling

    elif event_type == "account.connected":
        print(f"Account connected: {data.get('platform')} @{data.get('username')}")

    elif event_type == "account.disconnected":
        print(f"Account disconnected ({data.get('disconnectionType')}): {data.get('reason')}")
        # TODO: Prompt the user to reconnect

    else:
        # Zumpo has 154 subscribable event types; acknowledge the ones you don't handle
        print(f"Unhandled event: {event_type}")


@app.post("/webhooks/zumpo")
async def zumpo_webhook(event: Dict[str, Any] = Depends(verified_zumpo_event)):
    # Retries and redeliveries reuse the event id (body `id` == x-zumpo-event-id).
    # Dedupe on the id, never on contents: two different events can carry identical data.
    event_id = event.get("id")
    if event_id in processed_events:
        return {"received": True, "duplicate": True}
    processed_events.add(event_id)

    print(f"Received {event.get('type')} (id: {event_id})")
    handle_zumpo_event(event)

    # Acknowledge quickly; do slow work in a queue. Holding the connection open
    # is the usual cause of spurious retries.
    return {"received": True}


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
