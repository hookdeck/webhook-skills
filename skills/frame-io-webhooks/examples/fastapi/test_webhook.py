import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

SECRET = "test_frame_io_signing_secret"
os.environ["FRAME_IO_WEBHOOK_SECRET"] = SECRET
os.environ.pop("FRAME_IO_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, verify_frameio_signature, is_timestamp_fresh  # noqa: E402

client = TestClient(app)

# Published test vector from Frame.io's legacy webhook docs (same signing scheme):
# https://developer.frame.io/platform/v2/webhooks-overview
VECTOR_SECRET = "yxSE59T0gtZOFZxw6UhLwTkhd2m8ntNSdSWnApQ0xOnMEzSoXbD8sGFP4bzb7MbS"
VECTOR_TIMESTAMP = "1604004499"
VECTOR_BODY = (
    b'{"project":{"id":"f348e9f4-f142-42f9-b3bf-478d93f0feb4"},'
    b'"resource":{"id":"6aad9151-c216-4d6f-b5e9-530df551a426","type":"asset"},'
    b'"team":{"id":"aa891687-4b1e-4150-9b6d-9e4911c5b436"},'
    b'"type":"asset.label.updated",'
    b'"user":{"id":"59c9ade1-311b-4c3b-8231-b9d88e9a1a85"}}'
)
VECTOR_SIGNATURE = "v0=a77ce6856e609c884575c2fd211d07a9ad1c3f72e19c06ff710e8f086ffca883"

# V4 doc example payload (file.ready)
FILE_PAYLOAD = {
    "account": {"id": "6f70f1bd-7e89-4a7e-b4d3-7e576585a181"},
    "project": {"id": "7e46e495-4444-4555-8649-bee4d391a997"},
    "resource": {"id": "d3075547-4e64-45f0-ad12-d075660eddd2", "type": "file"},
    "type": "file.ready",
    "user": {"id": "56556a3f-859f-4b38-b6c6-e8625b5da8a5"},
    "workspace": {"id": "378fcbf7-6f88-4224-8139-6a743ed940b2"},
}
BODY = json.dumps(FILE_PAYLOAD).encode()


def sign(body: bytes, timestamp: str, key: str = SECRET) -> str:
    """"v0=" + hex(HMAC-SHA256(secret, "v0:" + timestamp + ":" + rawBody))."""
    message = b"v0:" + timestamp.encode() + b":" + body
    return "v0=" + hmac.new(key.encode(), message, hashlib.sha256).hexdigest()


def now_seconds() -> str:
    return str(int(time.time()))


def send(body: bytes, timestamp="__now__", signature="__auto__", content_type="application/json"):
    if timestamp == "__now__":
        timestamp = now_seconds()
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = sign(body, timestamp or "")
    if signature is not None:
        headers["X-Frameio-Signature"] = signature
    if timestamp is not None:
        headers["X-Frameio-Request-Timestamp"] = timestamp
    return client.post("/webhooks/frame-io", content=body, headers=headers)


class TestVerifyFrameioSignature:
    ts = "1700000000"

    def test_published_test_vector(self):
        assert verify_frameio_signature(VECTOR_BODY, VECTOR_SIGNATURE, VECTOR_TIMESTAMP, VECTOR_SECRET)
        assert sign(VECTOR_BODY, VECTOR_TIMESTAMP, VECTOR_SECRET) == VECTOR_SIGNATURE

    def test_accepts_valid_signature(self):
        assert verify_frameio_signature(BODY, sign(BODY, self.ts), self.ts, SECRET)

    def test_rejects_other_secret_timestamp_or_body(self):
        assert not verify_frameio_signature(BODY, sign(BODY, self.ts, "wrong_secret"), self.ts, SECRET)
        assert not verify_frameio_signature(BODY, sign(BODY, self.ts), "1700000001", SECRET)
        assert not verify_frameio_signature(b"{}", sign(BODY, self.ts), self.ts, SECRET)

    def test_rejects_missing_values(self):
        sig = sign(BODY, self.ts)
        assert not verify_frameio_signature(BODY, None, self.ts, SECRET)
        assert not verify_frameio_signature(BODY, "", self.ts, SECRET)
        assert not verify_frameio_signature(BODY, sig, None, SECRET)
        assert not verify_frameio_signature(BODY, sig, "", SECRET)
        assert not verify_frameio_signature(BODY, sig, self.ts, None)
        assert not verify_frameio_signature(BODY, sig, self.ts, "")

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY, self.ts)
        hex_digest = sig[3:]
        assert not verify_frameio_signature(BODY, hex_digest, self.ts, SECRET)
        assert not verify_frameio_signature(BODY, "v1=" + hex_digest, self.ts, SECRET)
        assert not verify_frameio_signature(BODY, sig[:-1], self.ts, SECRET)
        assert not verify_frameio_signature(BODY, sig + "a", self.ts, SECRET)
        assert not verify_frameio_signature(BODY, sig[:-1] + "g", self.ts, SECRET)
        assert not verify_frameio_signature(BODY, f"{sig},{sig}", self.ts, SECRET)
        assert not verify_frameio_signature(BODY, " " + sig, self.ts, SECRET)
        assert not verify_frameio_signature(BODY, sig + "\n", self.ts, SECRET)
        assert not verify_frameio_signature(BODY, "v0=" + "é" * 64, self.ts, SECRET)

    def test_accepts_hex_in_either_case(self):
        sig = sign(BODY, self.ts)
        assert verify_frameio_signature(BODY, "v0=" + sig[3:].upper(), self.ts, SECRET)


class TestIsTimestampFresh:
    now = 1700000000

    def test_off_by_default(self):
        assert is_timestamp_fresh("1", None, self.now)
        assert is_timestamp_fresh("1", 0, self.now)

    def test_uses_seconds_when_enabled(self):
        assert is_timestamp_fresh(str(self.now - 299), 300, self.now)
        assert not is_timestamp_fresh(str(self.now - 301), 300, self.now)
        assert not is_timestamp_fresh(str(self.now + 301), 300, self.now)
        assert not is_timestamp_fresh("not-a-number", 300, self.now)


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_published_test_vector_end_to_end(self, monkeypatch):
        monkeypatch.setenv("FRAME_IO_WEBHOOK_SECRET", VECTOR_SECRET)
        res = send(VECTOR_BODY, timestamp=VECTOR_TIMESTAMP, signature=VECTOR_SIGNATURE)
        assert res.status_code == 200

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "type": "comment.created",  "resource": { "id": "c1", "type": "comment" }, "note": "héllo ✓" }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, timestamp="1604004499").status_code == 200

    def test_tampered_body(self):
        tampered = json.dumps({**FILE_PAYLOAD, "type": "file.deleted"}).encode()
        assert send(tampered, signature=sign(BODY, now_seconds())).status_code == 401

    def test_wrong_secret(self):
        ts = now_seconds()
        assert send(BODY, timestamp=ts, signature=sign(BODY, ts, "wrong_secret")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-a-signature").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_timestamp(self):
        assert send(BODY, timestamp=None).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event_type",
        [
            "file.created", "file.upload.completed", "file.ready", "file.updated", "file.versioned",
            "comment.created", "comment.completed", "folder.created", "project.created",
            "share.viewed", "something.new",
        ],
    )
    def test_acknowledges_event_types(self, event_type):
        body = json.dumps({**FILE_PAYLOAD, "type": event_type}).encode()
        assert send(body).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("FRAME_IO_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_stale_timestamp_rejected_even_when_signed(self):
        stale = str(int(time.time()) - 3600)
        assert send(BODY, timestamp=stale).status_code == 401
