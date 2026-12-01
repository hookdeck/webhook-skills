# Generated with: vapi-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import hashlib
import hmac
import json
import os
from typing import Any, Dict, Mapping, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request

load_dotenv()

app = FastAPI(title="Vapi Webhook Handler")

# message.type values whose JSON reply Vapi uses to steer the live call.
REQUEST_RESPONSE_TYPES = [
    "assistant-request",
    "tool-calls",
    "transfer-destination-request",
    "knowledge-base-request",
    "handoff-destination-request",
]

# Informational message.type values: any 2xx acknowledges them.
INFORMATIONAL_TYPES = [
    "status-update",
    "end-of-call-report",
    "hang",
    "conversation-update",
    "transcript",
    "speech-update",
    "model-output",
    "transfer-update",
    "user-interrupted",
    "language-change-detected",
    "phone-call-control",
    "chat.created",
    "chat.deleted",
    "session.created",
    "session.updated",
    "session.deleted",
]


def verify_vapi_signature(
    raw_body: bytes,
    headers: Mapping[str, str],
    secret: Optional[str],
    algorithm: str = "sha256",
    payload_format: str = "{timestamp}.{body}",
    encoding: str = "hex",
) -> bool:
    """
    Verify a Vapi HMAC credential's signature.

    With Vapi's defaults, `x-signature` is a hex HMAC of `{x-timestamp}.{raw body}`
    keyed with the credential's secret. Pass the credential's algorithm, payload
    format and encoding if you changed them. A signature prefix such as `sha256=`
    isn't handled: strip it first if you set one.
    """
    signature = headers.get("x-signature")
    timestamp = headers.get("x-timestamp")
    if not secret or not signature:
        return False
    if "{timestamp}" in payload_format and not timestamp:
        return False

    # Fill the template with the x-timestamp header (not message.timestamp) and the raw body.
    before, _, after = payload_format.partition("{body}")
    signed = (
        before.replace("{timestamp}", timestamp or "").encode()
        + raw_body
        + after.replace("{timestamp}", timestamp or "").encode()
    )
    digest = hmac.new(secret.encode(), signed, getattr(hashlib, algorithm)).digest()
    expected = digest.hex() if encoding == "hex" else base64.b64encode(digest).decode()
    return hmac.compare_digest(signature, expected)


@app.post("/webhooks/vapi")
async def handle_vapi_webhook(request: Request):
    """Handle Vapi Server URL messages (informational and request/response types)."""
    # Read the raw body: the signature covers the exact bytes Vapi sent.
    raw_body = await request.body()
    if not verify_vapi_signature(
        raw_body,
        request.headers,
        os.getenv("VAPI_WEBHOOK_SECRET"),
        algorithm=os.getenv("VAPI_HMAC_ALGORITHM", "sha256"),
        payload_format=os.getenv("VAPI_PAYLOAD_FORMAT", "{timestamp}.{body}"),
        encoding=os.getenv("VAPI_SIGNATURE_ENCODING", "hex"),
    ):
        print("Vapi webhook signature verification failed")
        raise HTTPException(status_code=401, detail="Unauthorized")

    body: Dict[str, Any] = json.loads(raw_body)
    # The event type is NESTED at message.type, not a top-level field.
    message: Dict[str, Any] = body.get("message") or {}
    message_type = message.get("type")
    # A final-transcript subscription can send this variant of `transcript`.
    if message_type == 'transcript[transcriptType="final"]':
        message_type = "transcript"
    call_id = (message.get("call") or {}).get("id")
    print(f"Received Vapi message {message_type} (call {call_id})")

    # --- Request/response types: Vapi reads the JSON you return ---

    if message_type == "assistant-request":
        # Vapi allows 7.5 seconds end to end and never retries it. Return one of:
        # assistantId, assistant, squadId, squad, destination or error.
        return {"assistantId": os.getenv("VAPI_ASSISTANT_ID", "YOUR_ASSISTANT_ID")}

    if message_type == "tool-calls":
        # Return one result per entry in toolCallList.
        tool_call_list = message.get("toolCallList") or []
        results = [
            {
                "name": (tc.get("function") or {}).get("name"),
                "toolCallId": tc.get("id"),
                # Your code: run the tool and return its output as the result.
                "result": json.dumps({"status": "ok"}),
            }
            for tc in tool_call_list
        ]
        return {"results": results}

    if message_type == "transfer-destination-request":
        # Supply the destination for a transferCall that had none, or {"error": ...} to refuse.
        return {
            "destination": {
                "type": "number",
                "number": os.getenv("VAPI_TRANSFER_NUMBER", "+15551234567"),
            },
            "message": {"type": "request-start", "message": "Transferring you now."},
        }

    if message_type == "knowledge-base-request":
        # Your code: look up documents for message["messages"] and return them.
        return {"documents": []}

    if message_type == "handoff-destination-request":
        # Name the assistant to hand the call to (assistantId or assistantName).
        return {
            "destination": {
                "type": "assistant",
                "assistantId": os.getenv("VAPI_HANDOFF_ASSISTANT_ID", "YOUR_ASSISTANT_ID"),
            }
        }

    # --- Informational types: acknowledge with 200, no body needed ---

    if message_type == "status-update":
        print(f"Call status: {message.get('status')}")
    elif message_type == "end-of-call-report":
        # Sent once per call by default and not retried, so store it now.
        # Retries (with a backoffPlan) repeat it: skip a call.id you already saved.
        print(f"End of call: {message.get('endedReason')} cost: {message.get('cost')}")
        # Your code: save the report, keyed on message["call"]["id"].
    elif message_type == "transcript":
        print(f"Transcript: {message.get('role')} {message.get('transcript')}")
    elif message_type not in INFORMATIONAL_TYPES:
        print(f"Unhandled Vapi message type: {message_type}")

    return {"received": True}


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
