import logging
import math
import os

from carbium import CarbiumError
from carbium.webhooks import verify_webhook
from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, HTTPException, Request

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI()

# What to answer when verify_webhook refuses a delivery. Any other reason is a signature that does not hold: 401.
REFUSALS = {
    "missing_header": (400, "Missing webhook-id, webhook-timestamp or webhook-signature header"),
    "bad_secret": (500, "CARBIUM_WEBHOOK_SECRET is not a whsec_ secret"),
    "bad_json": (400, "Invalid JSON"),
}


def tolerance_seconds() -> float:
    """Optional replay window in seconds. Off by default: Hookdeck retries and replays keep the original
    timestamp, so a window would reject late redeliveries. Set CARBIUM_WEBHOOK_TOLERANCE_SECONDS to a
    positive whole number (Carbium advises 300) to opt in; anything else leaves the check off."""
    raw = (os.getenv("CARBIUM_WEBHOOK_TOLERANCE_SECONDS") or "").strip()
    return int(raw) if raw.isascii() and raw.isdigit() and int(raw) > 0 else math.inf


@app.get("/health")
async def health_check():
    return {"status": "ok"}


@app.post("/webhooks/carbium")
async def carbium_webhook(request: Request, background: BackgroundTasks):
    secret = os.getenv("CARBIUM_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(status_code=500, detail="CARBIUM_WEBHOOK_SECRET not configured")

    # The RAW bytes: do not parse before verifying
    raw_body = await request.body()
    try:
        events = verify_webhook(raw_body, request.headers, secret, tolerance_seconds=tolerance_seconds())
    except CarbiumError as err:
        status, detail = REFUSALS.get(err.reason, (401, "Invalid signature"))
        raise HTTPException(status_code=status, detail=detail) from None

    # Dedupe on webhook-id: it is the same on every try, and delivery is at least once.
    # The work runs once the answer is sent: Carbium waits 15 seconds, then sends the same event again
    for event in events:
        background.add_task(handle, request.headers["webhook-id"], event)
    return {"received": True}


def handle(webhook_id: str, event: dict) -> None:
    """There is no event type field: the shape of the item tells what arrived."""
    if event.get("test"):
        logger.info("Test delivery %s", webhook_id)
    elif event.get("truncated"):
        # The full body was over 65,536 bytes: fetch the rest with getTransaction(event["signature"])
        outcome = "failed" if event.get("err") else "succeeded"
        logger.info("Large transaction %s in slot %s: %s (%s)", event.get("signature"), event.get("slot"), outcome, webhook_id)
    else:
        signature = ((event.get("transaction") or {}).get("signatures") or [None])[0]
        outcome = "failed" if (event.get("meta") or {}).get("err") else "succeeded"
        logger.info("Transaction %s in slot %s: %s (%s)", signature, event.get("slot"), outcome, webhook_id)
