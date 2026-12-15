import base64
import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

# AhaSend secrets are used as-is: the whole string, prefix included, is the HMAC key
SECRET = "aha-whsec-k7Qm2pX9vR4tY8wZ1nB6cD3fG5hJ0lMs"
os.environ["AHASEND_WEBHOOK_SECRET"] = SECRET
os.environ.pop("AHASEND_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, verify_ahasend_signature, is_timestamp_fresh  # noqa: E402

client = TestClient(app)

# Known-answer vector, cross-checked against the official @ahasend/sdk 0.9.0 WebhookVerifier
VECTOR = {
    "secret": "aha-whsec-k7Qm2pX9vR4tY8wZ1nB6cD3fG5hJ0lMs",
    "id": "msg_2mLWq8n4ZB9xG3kJ7pR5tV1yC6dF",
    "timestamp": "1746525916",
    "body": b'{"type":"message.delivered","webhook_id":"abe11757-2886-4b55-96f1-0e0afc95795a","timestamp":"2025-05-06T10:05:16.687031577Z","data":{"account_id":"4cdd7bdd-294e-4762-892f-83d40abf5a87","event":"on_delivered","from":"sender@example.com","recipient":"recipient@example.com","subject":"Welcome to our service","message_id_header":"<message-id-12345@localhost>","id":"019a0c3e-7c3e-7b2a-9d4e-5f6a7b8c9d0e"}}',
    "signature": "v1,W46FBJaLm4IlsMMNXU138cDvoZK4wrzitNLSKSZ9zS4=",
}

# Example payload from AhaSend's message.bounced reference
BOUNCED_PAYLOAD = {
    "type": "message.bounced",
    "webhook_id": "abe11757-2886-4b55-96f1-0e0afc95795a",
    "timestamp": "2024-05-06T10:05:16.687031577Z",
    "data": {
        "account_id": "4cdd7bdd-294e-4762-892f-83d40abf5a87",
        "event": "on_bounced",
        "from": "sender@example.com",
        "recipient": "recipient@example.com",
        "subject": "Welcome to our service",
        "message_id_header": "<message-id-12345@localhost>",
        "id": "019a0c3e-7c3e-7b2a-9d4e-5f6a7b8c9d0e",
        "delivery_attempt": {
            "classification": "InvalidRecipient",
            "smtp_code": 550,
            "enhanced_status_code": "5.1.1",
            "response": "The email account that you tried to reach does not exist",
            "command": "RCPT TO",
        },
    },
}
BODY = json.dumps(BOUNCED_PAYLOAD).encode()


def sign(body: bytes, webhook_id: str, timestamp: str, key=SECRET) -> str:
    """base64(HMAC-SHA256(whole secret as UTF-8, "<id>.<timestamp>.<body>"))."""
    key_bytes = key if isinstance(key, bytes) else key.encode("utf-8")
    message = f"{webhook_id}.{timestamp}.".encode() + body
    return base64.b64encode(hmac.new(key_bytes, message, hashlib.sha256).digest()).decode()


def now_ts() -> str:
    return str(int(time.time()))


_AUTO = object()


def send(body: bytes, webhook_id=_AUTO, timestamp=_AUTO, signature=_AUTO, content_type="application/json"):
    if webhook_id is _AUTO:
        webhook_id = "msg_test_123"
    if timestamp is _AUTO:
        timestamp = now_ts()
    if signature is _AUTO:
        signature = "v1," + sign(body, webhook_id or "", timestamp or "")
    headers = {"Content-Type": content_type}
    if webhook_id is not None:
        headers["webhook-id"] = webhook_id
    if timestamp is not None:
        headers["webhook-timestamp"] = timestamp
    if signature is not None:
        headers["webhook-signature"] = signature
    return client.post("/webhooks/ahasend", content=body, headers=headers)


class TestVerifyAhaSendSignature:
    wid = "msg_test_123"
    ts = "1700000000"
    sig = "v1," + sign(BODY, "msg_test_123", "1700000000")

    def test_known_answer_vector(self):
        assert verify_ahasend_signature(
            VECTOR["body"], VECTOR["id"], VECTOR["timestamp"], VECTOR["signature"], VECTOR["secret"]
        )

    def test_accepts_valid_signature(self):
        assert verify_ahasend_signature(BODY, self.wid, self.ts, self.sig, SECRET)

    def test_accepts_any_matching_entry(self):
        other = "v1," + sign(BODY, self.wid, self.ts, "aha-whsec-old")
        assert verify_ahasend_signature(BODY, self.wid, self.ts, f"{other} {self.sig}", SECRET)
        assert verify_ahasend_signature(BODY, self.wid, self.ts, f"v2,abc {self.sig}", SECRET)

    def test_rejects_tampered_body_id_or_timestamp(self):
        assert not verify_ahasend_signature(b"{}", self.wid, self.ts, self.sig, SECRET)
        assert not verify_ahasend_signature(BODY, "msg_other", self.ts, self.sig, SECRET)
        assert not verify_ahasend_signature(BODY, self.wid, "1700000001", self.sig, SECRET)

    def test_rejects_wrong_secret(self):
        assert not verify_ahasend_signature(BODY, self.wid, self.ts, self.sig, "aha-whsec-wrong")

    def test_rejects_stripped_or_decoded_key(self):
        stripped = SECRET.removeprefix("aha-whsec-")
        bad = "v1," + sign(BODY, self.wid, self.ts, stripped)
        assert not verify_ahasend_signature(BODY, self.wid, self.ts, bad, SECRET)
        decoded = base64.b64decode(stripped + "=" * (-len(stripped) % 4))
        bad = "v1," + sign(BODY, self.wid, self.ts, decoded)
        assert not verify_ahasend_signature(BODY, self.wid, self.ts, bad, SECRET)

    def test_rejects_missing_values(self):
        assert not verify_ahasend_signature(BODY, None, self.ts, self.sig, SECRET)
        assert not verify_ahasend_signature(BODY, self.wid, None, self.sig, SECRET)
        assert not verify_ahasend_signature(BODY, self.wid, self.ts, None, SECRET)
        assert not verify_ahasend_signature(BODY, self.wid, self.ts, "", SECRET)
        assert not verify_ahasend_signature(BODY, self.wid, self.ts, self.sig, None)
        assert not verify_ahasend_signature(BODY, self.wid, self.ts, self.sig, "")

    def test_rejects_malformed_signatures(self):
        b64 = self.sig[3:]
        for bad in [
            b64,  # no version
            "v2," + b64,  # wrong version
            "v1," + b64[:-1],  # short
            "v1," + b64.rstrip("="),  # unpadded
            "v1," + b64[:43] + "!",
            "v1," + b64 + b64,
            "v1," + b64.lower(),
            "v1," + b64 + "\n",
            "v1," + "é" * 44,
        ]:
            assert not verify_ahasend_signature(BODY, self.wid, self.ts, bad, SECRET), bad


class TestIsTimestampFresh:
    now = 1700000000

    def test_off_by_default(self):
        assert is_timestamp_fresh("1", 0, self.now)

    def test_checks_both_directions_in_seconds(self):
        assert is_timestamp_fresh(str(self.now - 299), 300, self.now)
        assert not is_timestamp_fresh(str(self.now - 301), 300, self.now)
        assert not is_timestamp_fresh(str(self.now + 301), 300, self.now)
        assert not is_timestamp_fresh("not-a-number", 300, self.now)


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_known_answer_vector(self):
        assert VECTOR["secret"] == SECRET
        res = send(VECTOR["body"], webhook_id=VECTOR["id"], timestamp=VECTOR["timestamp"], signature=VECTOR["signature"])
        assert res.status_code == 200

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "type": "message.delivered",  "data": { "recipient": "héllo@example.com" } }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, timestamp="1700000000").status_code == 200

    def test_tampered_body(self):
        sig = "v1," + sign(BODY, "msg_test_123", now_ts())
        assert send(BODY.replace(b"recipient@", b"attacker@"), signature=sig).status_code == 401

    def test_wrong_secret(self):
        ts = now_ts()
        sig = "v1," + sign(BODY, "msg_test_123", ts, "aha-whsec-wrong")
        assert send(BODY, timestamp=ts, signature=sig).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="v1,not-base64").status_code == 401

    @pytest.mark.parametrize("missing", ["webhook_id", "timestamp", "signature"])
    def test_missing_header(self, missing):
        assert send(BODY, **{missing: None}).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event_type",
        [
            "message.reception", "message.delivered", "message.transient_error", "message.failed",
            "message.bounced", "message.suppressed", "message.opened", "message.clicked",
            "suppression.created", "contact.updated", "something.new",
        ],
    )
    def test_acknowledges_event_types(self, event_type):
        body = json.dumps({**BOUNCED_PAYLOAD, "type": event_type}).encode()
        assert send(body).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("AHASEND_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_stale_timestamp_rejected_even_when_signed(self):
        stale = str(int(time.time()) - 3600)
        assert send(BODY, timestamp=stale).status_code == 401
