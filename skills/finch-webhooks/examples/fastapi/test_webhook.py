import base64
import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

# Finch webhook secrets are base64; the HMAC key is the decoded bytes.
# This is the secret from Finch's published SDK test vector.
SECRET = "5WbX5kEWLlfzsGNjH64I8lOOqUB6e8FH"
os.environ["FINCH_WEBHOOK_SECRET"] = SECRET
os.environ.pop("FINCH_WEBHOOK_TOLERANCE_SECONDS", None)

from main import (  # noqa: E402
    app,
    decode_finch_secret,
    is_timestamp_fresh,
    verify_finch_signature,
)

client = TestClient(app)

# Published test vector (Finch SDK tests, finch-api-node tests/api-resources/webhooks.test.ts)
VECTOR = {
    "body": b'{"company_id":"720be419-0293-4d32-a707-32179b0827ab"}',
    "event_id": "msg_2Lh9KRb0pzN4LePd3XiA4v12Axj",
    "timestamp": "1676312382",
    "signature": "m7y0TV2C+hlHxU42wCieApTSTaA8/047OAplBqxIV/s=",
}

# Doc example payload (account.updated)
ACCOUNT_PAYLOAD = {
    "company_id": "720be419-0293-4d32-a707-32179b0827ab",
    "account_id": "fa872170-b49d-4fb5-aa39-fb1515db0925",
    "connection_id": "0057d3d2-fb43-4815-9f71-01ba4862d09f",
    "event_type": "account.updated",
    "data": {"status": "connected", "authentication_method": "assisted"},
    "entity_id": "61a9f5ba-95be-465d-a19b-34e19a07dd1c",
}
BODY = json.dumps(ACCOUNT_PAYLOAD).encode()
WRONG_SECRET = base64.b64encode(b"wrong-secret-bytes").decode()


def sign(body: bytes, event_id: str, timestamp: str, secret: str = SECRET) -> str:
    """base64(HMAC-SHA256(base64decode(secret), "eventId.timestamp.body"))."""
    message = f"{event_id}.{timestamp}.".encode() + body
    return base64.b64encode(
        hmac.new(base64.b64decode(secret), message, hashlib.sha256).digest()
    ).decode()


def now_seconds() -> str:
    return str(int(time.time()))


def send(body: bytes, event_id="msg_test_123", timestamp="__now__", signature="__auto__",
         content_type="application/json"):
    if timestamp == "__now__":
        timestamp = now_seconds()
    if signature == "__auto__":
        signature = "v1," + sign(body, event_id or "", timestamp or "")
    headers = {"Content-Type": content_type}
    if event_id is not None:
        headers["Finch-Event-Id"] = event_id
    if timestamp is not None:
        headers["Finch-Timestamp"] = timestamp
    if signature is not None:
        headers["Finch-Signature"] = signature
    return client.post("/webhooks/finch", content=body, headers=headers)


class TestVerifyFinchSignature:
    id = "msg_abc"
    ts = "1700000000"

    def test_published_test_vector(self):
        assert verify_finch_signature(
            VECTOR["body"], VECTOR["event_id"], VECTOR["timestamp"], "v1," + VECTOR["signature"], SECRET
        )

    def test_accepts_valid_signature(self):
        assert verify_finch_signature(BODY, self.id, self.ts, "v1," + sign(BODY, self.id, self.ts), SECRET)

    def test_accepts_whsec_prefixed_secret(self):
        header = "v1," + sign(BODY, self.id, self.ts)
        assert verify_finch_signature(BODY, self.id, self.ts, header, "whsec_" + SECRET)

    def test_accepts_any_matching_v1_entry(self):
        other = sign(BODY, self.id, self.ts, base64.b64encode(b"another-secret-key").decode())
        header = f"v1,{other} v1,{sign(BODY, self.id, self.ts)}"
        assert verify_finch_signature(BODY, self.id, self.ts, header, SECRET)

    def test_ignores_other_versions(self):
        header = "v2," + sign(BODY, self.id, self.ts)
        assert not verify_finch_signature(BODY, self.id, self.ts, header, SECRET)

    def test_rejects_tampered_body_event_id_or_timestamp(self):
        header = "v1," + sign(BODY, self.id, self.ts)
        assert not verify_finch_signature(b"{}", self.id, self.ts, header, SECRET)
        assert not verify_finch_signature(BODY, "msg_other", self.ts, header, SECRET)
        assert not verify_finch_signature(BODY, self.id, "1700000001", header, SECRET)

    def test_rejects_wrong_secret(self):
        header = "v1," + sign(BODY, self.id, self.ts, WRONG_SECRET)
        assert not verify_finch_signature(BODY, self.id, self.ts, header, SECRET)

    def test_rejects_missing_values(self):
        header = "v1," + sign(BODY, self.id, self.ts)
        assert not verify_finch_signature(BODY, self.id, self.ts, None, SECRET)
        assert not verify_finch_signature(BODY, self.id, self.ts, "", SECRET)
        assert not verify_finch_signature(BODY, None, self.ts, header, SECRET)
        assert not verify_finch_signature(BODY, self.id, None, header, SECRET)
        assert not verify_finch_signature(BODY, self.id, self.ts, header, None)

    def test_rejects_malformed_signatures_without_raising(self):
        sig = sign(BODY, self.id, self.ts)
        for header in [
            sig,
            "v1," + sig[:-1],
            "v1," + sig.rstrip("="),
            "v1," + sig[:43] + "!",
            "v1," + sig + sig,
            "v1," + sig.lower(),
            "v1 " + sig,
            "v1,",
            " ",
            "v1,é" + sig[1:],
        ]:
            assert not verify_finch_signature(BODY, self.id, self.ts, header, SECRET)

    def test_rejects_non_base64_secret(self):
        assert decode_finch_secret("not base64!") is None
        assert decode_finch_secret("whsec_") is None
        header = "v1," + sign(BODY, self.id, self.ts)
        assert not verify_finch_signature(BODY, self.id, self.ts, header, "not base64!")


class TestIsTimestampFresh:
    now = 1700000000

    def test_off_by_default(self):
        assert is_timestamp_fresh("1", None, self.now)
        assert is_timestamp_fresh("1", 0, self.now)

    def test_uses_seconds_when_enabled(self):
        assert is_timestamp_fresh(str(self.now - 299), 300, self.now)
        assert is_timestamp_fresh(str(self.now + 299), 300, self.now)
        assert not is_timestamp_fresh(str(self.now - 301), 300, self.now)
        assert not is_timestamp_fresh("not-a-number", 300, self.now)


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_published_test_vector_with_tolerance_off(self):
        res = send(
            VECTOR["body"],
            event_id=VECTOR["event_id"],
            timestamp=VECTOR["timestamp"],
            signature="v1," + VECTOR["signature"],
        )
        assert res.status_code == 200

    def test_body_that_would_not_survive_reserialization(self):
        raw = '{ "event_type": "directory.updated",  "data": { "individual_id": "x" }, "note": "héllo" }'.encode()
        assert send(raw).status_code == 200

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_tampered_body(self):
        tampered = BODY.replace(b"connected", b"reauth")
        res = send(tampered, signature="v1," + sign(BODY, "msg_test_123", now_seconds()))
        assert res.status_code == 401

    def test_wrong_secret(self):
        ts = now_seconds()
        res = send(BODY, timestamp=ts, signature="v1," + sign(BODY, "msg_test_123", ts, WRONG_SECRET))
        assert res.status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="v1,not-base64").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_event_id(self):
        assert send(BODY, event_id=None).status_code == 401

    def test_missing_timestamp(self):
        assert send(BODY, timestamp=None).status_code == 401

    def test_signed_body_not_json(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event_type",
        [
            "account.updated",
            "job.initial_data_sync_org.succeeded",
            "job.initial_data_sync_payroll.succeeded",
            "job.data_sync_all.completed",
            "job.benefit_enroll.completed",
            "company.updated",
            "directory.created",
            "employment.updated",
            "individual.deleted",
            "payment.created",
            "pay_statement.created",
            "test",
            "something.new",
        ],
    )
    def test_acknowledges_events(self, event_type):
        body = json.dumps({**ACCOUNT_PAYLOAD, "event_type": event_type}).encode()
        assert send(body).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("FINCH_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_accepts_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_rejects_stale_timestamp(self):
        stale = str(int(time.time()) - 3600)
        assert send(BODY, timestamp=stale).status_code == 401
