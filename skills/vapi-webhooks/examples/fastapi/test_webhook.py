import base64
import hashlib
import hmac
import json
import os
import time

from fastapi.testclient import TestClient

# Set the test secret before importing the app
os.environ["VAPI_WEBHOOK_SECRET"] = "test_vapi_hmac_secret"

from main import app, verify_vapi_signature

client = TestClient(app)

SECRET = os.environ["VAPI_WEBHOOK_SECRET"]


def message(message_type, **extra):
    """Build a Vapi delivery body. The event type is NESTED at message.type."""
    msg = {"type": message_type, "call": {"id": "call_123"}, "timestamp": 1712345678000}
    msg.update(extra)
    return {"message": msg}


def sign(raw_body: bytes, timestamp: str, secret: str = SECRET) -> str:
    """Sign like a Vapi HMAC credential on its defaults: hex HMAC-SHA256 of {x-timestamp}.{body}."""
    return hmac.new(secret.encode(), timestamp.encode() + b"." + raw_body, hashlib.sha256).hexdigest()


def post(body, secret=SECRET):
    raw_body = json.dumps(body).encode()
    timestamp = str(int(time.time() * 1000))
    headers = {"Content-Type": "application/json", "x-timestamp": timestamp}
    if secret is not None:
        headers["x-signature"] = sign(raw_body, timestamp, secret)
    return client.post("/webhooks/vapi", content=raw_body, headers=headers)


class TestVerifyVapiSignature:
    raw_body = json.dumps(message("status-update", status="ended")).encode()
    timestamp = "1712345678123"

    def test_accepts_default_format(self):
        headers = {"x-timestamp": self.timestamp, "x-signature": sign(self.raw_body, self.timestamp)}
        assert verify_vapi_signature(self.raw_body, headers, SECRET) is True

    def test_accepts_body_only_format(self):
        signature = hmac.new(SECRET.encode(), self.raw_body, hashlib.sha256).hexdigest()
        assert (
            verify_vapi_signature(
                self.raw_body, {"x-signature": signature}, SECRET, payload_format="{body}"
            )
            is True
        )

    def test_supports_sha512_and_base64(self):
        digest = hmac.new(
            SECRET.encode(), self.timestamp.encode() + b"." + self.raw_body, hashlib.sha512
        ).digest()
        headers = {"x-timestamp": self.timestamp, "x-signature": base64.b64encode(digest).decode()}
        assert (
            verify_vapi_signature(
                self.raw_body, headers, SECRET, algorithm="sha512", encoding="base64"
            )
            is True
        )

    def test_rejects_tampered_body(self):
        headers = {"x-timestamp": self.timestamp, "x-signature": sign(self.raw_body, self.timestamp)}
        tampered = self.raw_body.replace(b"ended", b"queued")
        assert verify_vapi_signature(tampered, headers, SECRET) is False

    def test_rejects_missing_timestamp(self):
        headers = {"x-signature": sign(self.raw_body, self.timestamp)}
        assert verify_vapi_signature(self.raw_body, headers, SECRET) is False

    def test_rejects_wrong_secret(self):
        headers = {
            "x-timestamp": self.timestamp,
            "x-signature": sign(self.raw_body, self.timestamp, "nope"),
        }
        assert verify_vapi_signature(self.raw_body, headers, SECRET) is False


class TestVapiVerification:
    def test_missing_signature_returns_401(self):
        assert post(message("status-update"), secret=None).status_code == 401

    def test_wrong_secret_returns_401(self):
        assert post(message("status-update"), secret="wrong_secret").status_code == 401


class TestInformationalTypes:
    def test_status_update_returns_200(self):
        response = post(message("status-update", status="in-progress"))
        assert response.status_code == 200
        assert response.json() == {"received": True}

    def test_end_of_call_report_returns_200(self):
        response = post(message("end-of-call-report", endedReason="hangup", cost=0.03))
        assert response.status_code == 200

    def test_unknown_type_acknowledged_with_200(self):
        assert post(message("some-future-message")).status_code == 200


class TestRequestResponseTypes:
    def test_assistant_request_returns_assistant_id(self):
        response = post(message("assistant-request"))
        assert response.status_code == 200
        assert "assistantId" in response.json()

    def test_tool_calls_returns_one_result_per_call(self):
        body = message(
            "tool-calls",
            toolCallList=[
                {"id": "tc_1", "type": "function", "function": {"name": "get_weather", "arguments": {}}},
                {"id": "tc_2", "type": "function", "function": {"name": "get_time", "arguments": {}}},
            ],
        )
        response = post(body)
        assert response.status_code == 200
        results = response.json()["results"]
        assert len(results) == 2
        assert results[0]["name"] == "get_weather"
        assert results[0]["toolCallId"] == "tc_1"

    def test_transfer_destination_request_returns_destination(self):
        response = post(message("transfer-destination-request"))
        assert response.status_code == 200
        assert "destination" in response.json()

    def test_knowledge_base_request_returns_documents(self):
        response = post(message("knowledge-base-request"))
        assert response.status_code == 200
        assert isinstance(response.json()["documents"], list)

    def test_handoff_destination_request_returns_assistant(self):
        response = post(message("handoff-destination-request"))
        assert response.status_code == 200
        assert response.json()["destination"]["type"] == "assistant"


class TestHealth:
    def test_health_returns_ok(self):
        response = client.get("/health")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}
