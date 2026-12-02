# Generated with: ukg-ready-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hmac
import json
import os

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request

load_dotenv()

app = FastAPI()


def safe_equal(a: str, b: str) -> bool:
    """Constant-time comparison. Encode both sides to bytes: compare_digest raises
    TypeError on non-ASCII str."""
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def verify_ukg_ready_request(headers, config=os.environ) -> bool:
    """UKG Ready (Ready only, not UKG Pro) does not sign payloads. With Bearer Token
    authentication it is expected to send `Authorization: Bearer <token>`. Compare the WHOLE header
    value, including the "Bearer " prefix: do not strip, parse or base64-decode it.
    """
    expected = config.get("UKG_READY_AUTHORIZATION")
    if not expected:
        return False  # never accept when unconfigured
    received = headers.get("authorization")
    if not received:
        return False
    return safe_equal(received, expected)


async def require_ukg_ready_auth(request: Request) -> None:
    """FastAPI dependency: reject the request before the body is parsed."""
    if not verify_ukg_ready_request(request.headers):
        raise HTTPException(status_code=401, detail="Invalid or missing Authorization header")


def handle_payload(event: dict) -> None:
    # Every delivery uses one envelope (Webhooks Events Catalog): EventId, EventTime (UTC),
    # EventType, CompanyName and Payload, which holds the fields selected on the subscription.
    # UKG prints EventType values only for ACCOUNT_CREATED and EMPLOYEE_SCHEDULE_UPDATE
    # (ACCOUNT_UPDATED appears as a Category), so capture one delivery per subscription before
    # routing on other values. The Employee Schedule Update example puts CompanyName inside Payload.
    event_type = event.get("EventType")
    print(f"UKG Ready {event_type} {event.get('EventId')} at {event.get('EventTime')}")
    if event_type == "ACCOUNT_CREATED":
        pass  # Your code: create the employee from event["Payload"]["EmployeeId"] and the selected fields (upsert)
    elif event_type == "EMPLOYEE_SCHEDULE_UPDATE":
        pass  # Your code: replace the employee's schedule from event["Payload"]["WeekScheduleTable"]
    else:
        # Log EventType values you don't handle yet, and still return 200
        print(f"Unhandled UKG Ready EventType: {event_type}")


@app.post("/webhooks/ukg-ready", dependencies=[Depends(require_ukg_ready_auth)])
async def ukg_ready_webhook(request: Request):
    # Read the raw body so any content type works.
    raw_body = await request.body()

    try:
        payload = json.loads(raw_body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Expected a JSON object")

    try:
        handle_payload(payload)
    except Exception as err:  # noqa: BLE001
        print(f"Error handling UKG Ready webhook: {err}")
        raise HTTPException(status_code=500, detail="Handler error")

    return {"received": True}


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
