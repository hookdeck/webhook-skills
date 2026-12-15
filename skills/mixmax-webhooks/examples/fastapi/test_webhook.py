import base64
import hashlib
import hmac
import json
import os
import time
import uuid

import pytest
from fastapi.testclient import TestClient

# Mixmax secrets are "whsec_" + base64 of the HMAC key.
# This one is Mixmax's published placeholder (32 zero bytes), not a real secret.
SECRET = "whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
os.environ["MIXMAX_WEBHOOK_SECRET"] = SECRET
os.environ.pop("MIXMAX_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, verify_mixmax_signature, is_timestamp_fresh, signing_key  # noqa: E402

client = TestClient(app)

# Published test vector (https://developer.mixmax.com/reference/verifying-webhooks)
VECTOR_ID = "00000000-0000-4000-8000-000000000000"
VECTOR_TS = "1791468381"
VECTOR_BODY = b'{"eventName":"call:recording-available","eventId":"65f000000000000000000001:recording-available","callId":"65f000000000000000000001","userId":"65f000000000000000000002","workspaceId":"65f000000000000000000003","recordingStartedAt":"2026-10-08T14:03:11.000Z","recordingDurationSeconds":184,"occurredAt":"2026-10-08T14:06:20.412Z","recordingUrl":"https://api.mixmax.com/v1/calls/65f000000000000000000001/recording"}'
VECTOR_SIG = "v1,97yqJFN2Tx0WlGgkygjuwQaZHhjsIy1E+eP6ejjShHk="

# Doc example payload (call:completed)
CALL_COMPLETED = {
    "eventName": "call:completed",
    "callId": "65f000000000000000000001",
    "userId": "65f000000000000000000002",
    "created": 1791468184512,
    "fromPhoneNumber": {"phoneNumber": "+15555550100", "friendlyName": "(555) 555-0100"},
    "phoneNumber": "+15555550123",
    "email": "contact@example.com",
    "fullName": "Example Contact",
    "startedAt": "2026-10-08T14:03:05.000Z",
    "completedAt": "2026-10-08T14:06:15.000Z",
}
BODY = json.dumps(CALL_COMPLETED).encode()

AUTO = object()


def sign(body: bytes, webhook_id: str, timestamp: str, secret: str = SECRET) -> str:
    """"v1," + base64(HMAC-SHA256(base64decode(secret sans whsec_), "id.timestamp.body"))."""
    key = base64.b64decode(secret.removeprefix("whsec_"))
    digest = hmac.new(key, f"{webhook_id}.{timestamp}.".encode() + body, hashlib.sha256).digest()
    return "v1," + base64.b64encode(digest).decode()


def send(body: bytes, webhook_id=AUTO, timestamp=AUTO, signature=AUTO, content_type="application/json"):
    if webhook_id is AUTO:
        webhook_id = str(uuid.uuid4())
    if timestamp is AUTO:
        timestamp = str(int(time.time()))
    if signature is AUTO:
        signature = sign(body, webhook_id or "", timestamp or "")
    headers = {"Content-Type": content_type}
    if webhook_id is not None:
        headers["X-Mixmax-Webhook-Id"] = webhook_id
    if timestamp is not None:
        headers["X-Mixmax-Timestamp"] = timestamp
    if signature is not None:
        headers["X-Mixmax-Signature"] = signature
    return client.post("/webhooks/mixmax", content=body, headers=headers)


class TestVerifyMixmaxSignature:
    def test_published_test_vector(self):
        assert sign(VECTOR_BODY, VECTOR_ID, VECTOR_TS) == VECTOR_SIG
        assert verify_mixmax_signature(VECTOR_BODY, VECTOR_ID, VECTOR_TS, VECTOR_SIG, SECRET)

    def test_secret_without_prefix(self):
        assert verify_mixmax_signature(VECTOR_BODY, VECTOR_ID, VECTOR_TS, VECTOR_SIG, SECRET[6:])

    def test_rejects_other_secret_body_id_or_timestamp(self):
        other = "whsec_" + base64.b64encode(b"another-secret-key-of-32-bytes!!").decode()
        assert not verify_mixmax_signature(VECTOR_BODY, VECTOR_ID, VECTOR_TS, VECTOR_SIG, other)
        assert not verify_mixmax_signature(VECTOR_BODY + b" ", VECTOR_ID, VECTOR_TS, VECTOR_SIG, SECRET)
        assert not verify_mixmax_signature(
            VECTOR_BODY, "00000000-0000-4000-8000-000000000001", VECTOR_TS, VECTOR_SIG, SECRET
        )
        assert not verify_mixmax_signature(VECTOR_BODY, VECTOR_ID, "1791468382", VECTOR_SIG, SECRET)

    def test_rejects_missing_values(self):
        assert not verify_mixmax_signature(VECTOR_BODY, None, VECTOR_TS, VECTOR_SIG, SECRET)
        assert not verify_mixmax_signature(VECTOR_BODY, "", VECTOR_TS, VECTOR_SIG, SECRET)
        assert not verify_mixmax_signature(VECTOR_BODY, VECTOR_ID, None, VECTOR_SIG, SECRET)
        assert not verify_mixmax_signature(VECTOR_BODY, VECTOR_ID, VECTOR_TS, None, SECRET)
        assert not verify_mixmax_signature(VECTOR_BODY, VECTOR_ID, VECTOR_TS, "", SECRET)
        assert not verify_mixmax_signature(VECTOR_BODY, VECTOR_ID, VECTOR_TS, VECTOR_SIG, None)
        assert not verify_mixmax_signature(VECTOR_BODY, VECTOR_ID, VECTOR_TS, VECTOR_SIG, "whsec_")

    def test_rejects_malformed_signatures_and_secrets(self):
        digest = VECTOR_SIG[3:]
        for bad in [
            digest,
            "v2," + digest,
            "v1," + digest[:-1],
            "v1," + digest[:42] + "!=",
            VECTOR_SIG + " " + VECTOR_SIG,
            VECTOR_SIG + "\n",
            VECTOR_SIG.lower(),
            "v1," + "é" * 44,
        ]:
            assert not verify_mixmax_signature(VECTOR_BODY, VECTOR_ID, VECTOR_TS, bad, SECRET)
        assert signing_key("whsec_not base64!") is None


class TestIsTimestampFresh:
    now = 1791468381

    def test_off_by_default(self):
        assert is_timestamp_fresh("1", None, self.now)
        assert is_timestamp_fresh("1", 0, self.now)

    def test_uses_seconds_when_enabled(self):
        assert is_timestamp_fresh(str(self.now - 299), 300, self.now)
        assert not is_timestamp_fresh(str(self.now - 301), 300, self.now)
        assert not is_timestamp_fresh("not-a-number", 300, self.now)


class TestWebhookEndpoint:
    def test_published_test_vector_delivery(self):
        res = send(VECTOR_BODY, VECTOR_ID, VECTOR_TS, VECTOR_SIG)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_valid_webhook(self):
        assert send(BODY).status_code == 200

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "eventName": "call:started",  "callId": "65f000000000000000000001", "fullName": "Zoë Exämple" }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, timestamp="1700000000").status_code == 200

    def test_tampered_body(self):
        tampered = VECTOR_BODY.replace(b"184", b"185")
        assert send(tampered, VECTOR_ID, VECTOR_TS, VECTOR_SIG).status_code == 401

    def test_wrong_secret(self):
        webhook_id, ts = str(uuid.uuid4()), str(int(time.time()))
        wrong = sign(BODY, webhook_id, ts, "whsec_" + base64.b64encode(b"wrong").decode())
        assert send(BODY, webhook_id, ts, wrong).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="v1,not-base64").status_code == 401

    @pytest.mark.parametrize("missing", ["webhook_id", "timestamp", "signature"])
    def test_missing_header(self, missing):
        assert send(BODY, **{missing: None}).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event_name",
        ["call:recording-available", "call:started", "call:completed", "message:received", "opened", "something:new"],
    )
    def test_acknowledges_events(self, event_name):
        body = json.dumps({**CALL_COMPLETED, "eventName": event_name}).encode()
        assert send(body).status_code == 200

    def test_custom_payload_without_event_name(self):
        assert send(json.dumps({"hello": "world"}).encode()).status_code == 200

    def test_send_test_event(self):
        body = json.dumps({"eventName": "call:recording-available", "test": True}).encode()
        assert send(body).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("MIXMAX_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_stale_timestamp_rejected_even_when_signed(self):
        assert send(BODY, timestamp=str(int(time.time()) - 3600)).status_code == 401
