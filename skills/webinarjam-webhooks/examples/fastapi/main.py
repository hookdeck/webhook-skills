# Generated with: webinarjam-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hmac
import json
import os
from urllib.parse import parse_qsl

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request

load_dotenv()

app = FastAPI()


def safe_equal(a: str, b: str) -> bool:
    """Constant-time comparison on bytes (compare_digest raises on non-ASCII str)."""
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def verify_webinarjam_request(headers, config=os.environ) -> bool:
    """WebinarJam does not sign requests. The only authentication is the header you add on
    the Custom Webhook integration: the Bearer token option sends the token in the Authorization
    header (WebinarJam doesn't print the exact value, so log one request and store exactly what
    arrives), and the Custom header option sends the name and value you chose. The header name
    comes from WEBINARJAM_WEBHOOK_HEADER (default Authorization) and the WHOLE value is compared
    with WEBINARJAM_WEBHOOK_SECRET. Don't strip a prefix.
    """
    expected = config.get("WEBINARJAM_WEBHOOK_SECRET")
    if not expected:
        return False  # never accept when unconfigured
    name = config.get("WEBINARJAM_WEBHOOK_HEADER") or "Authorization"
    received = headers.get(name)  # Starlette headers are case-insensitive
    if not received:
        return False
    return safe_equal(received, expected)


async def require_webinarjam_auth(request: Request) -> None:
    """FastAPI dependency: reject the request before the body is parsed."""
    if not os.environ.get("WEBINARJAM_WEBHOOK_SECRET"):
        raise HTTPException(status_code=500, detail="Webhook authentication not configured")
    if not verify_webinarjam_request(request.headers):
        raise HTTPException(status_code=401, detail="Invalid or missing webhook credential")


def parse_body(raw: bytes, content_type: str):
    """WebinarJam documents neither the content type nor the field names, so parse what
    arrives: form fields, JSON, or the raw text if it's neither. Log a real request and adjust."""
    text = raw.decode("utf-8", errors="replace")
    if "application/x-www-form-urlencoded" in content_type:
        return dict(parse_qsl(text, keep_blank_values=True))
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return {"raw": text}


def handle_trigger(trigger, lead) -> None:
    # WebinarJam sends no documented field naming the trigger. Give each automation rule its
    # own URL with a `trigger` parameter you choose, such as
    # https://example.com/webhooks/webinarjam?trigger=registered. These values are yours.
    if trigger == "registered":  # rule: If they register
        pass  # Your code: add the lead to your CRM

    elif trigger == "attended-live":  # rule: If they attend the live webinar
        pass  # Your code: tag the lead as an attendee

    elif trigger == "attended-replay":  # rule: If they attend the webinar replay
        pass  # Your code: tag the lead as a replay viewer

    elif trigger == "purchased":  # rule: If they purchase your product
        pass  # Your code: mark the lead as a customer

    elif trigger == "missed":  # rule: If they miss the webinar (sent after the session ends)
        pass  # Your code: send the replay link

    elif trigger == "left-early":  # rule: If they leave early (sent after the session ends)
        pass  # Your code: follow up with the replay

    else:
        print(f"Unrouted WebinarJam request (trigger={trigger}): {lead}")


@app.post("/webhooks/webinarjam", dependencies=[Depends(require_webinarjam_auth)])
async def webinarjam_webhook(request: Request):
    # Read the raw body so any content type works.
    lead = parse_body(await request.body(), request.headers.get("content-type", ""))

    try:
        handle_trigger(request.query_params.get("trigger"), lead)
    except Exception as err:  # noqa: BLE001
        print(f"Error handling WebinarJam webhook: {err}")
        raise HTTPException(status_code=500, detail="Handler error")

    return {"received": True}


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
