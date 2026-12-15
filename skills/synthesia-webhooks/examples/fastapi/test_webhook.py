import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

SECRET = "test_synthesia_webhook_secret"
os.environ["SYNTHESIA_WEBHOOK_SECRET"] = SECRET
os.environ.pop("SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, verify_synthesia_signature, is_timestamp_fresh  # noqa: E402

client = TestClient(app)

# Doc example payloads
COMPLETED_EVENT = {
    "type": "video.completed",
    "data": {
        "callbackId": "john@example.com",
        "captions": {"srt": "https://example.com/c.srt", "vtt": "https://example.com/c.vtt"},
        "createdAt": 1602512112,
        "description": "This is my first synthetic video, made with the Synthesia API!",
        "download": "https://example.com/video.mp4",
        "duration": "0:00:59.000000",
        "id": "1234-abcd",
        "lastUpdatedAt": 1602512112,
        "status": "complete",
        "thumbnail": {"image": "https://example.com/t.jpg", "gif": "https://example.com/t.gif"},
        "title": "Hello, World!",
        "visibility": "private",
    },
}
FAILED_EVENT = {
    "type": "video.failed",
    "data": {
        "id": "1234-abcd",
        "title": "Hello, World!",
        "description": "This is my first synthetic video, made with the Synthesia API!",
        "status": "error",
        "createdAt": 1602512112,
        "message": "Video failed: User does not have access to Avatar 1234-abcd",
    },
}
BODY = json.dumps(COMPLETED_EVENT).encode()


def sign(body: bytes, timestamp: str, key: str = SECRET) -> str:
    """hex(HMAC-SHA256(secret, timestamp + "." + rawBody))."""
    return hmac.new(key.encode(), timestamp.encode("latin-1") + b"." + body, hashlib.sha256).hexdigest()


def now_seconds() -> str:
    return str(int(time.time()))


def send(body: bytes, timestamp="__now__", signature="__auto__", content_type="application/json"):
    if timestamp == "__now__":
        timestamp = now_seconds()
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = sign(body, timestamp or "")
    if signature is not None:
        headers["Synthesia-Signature"] = signature
    if timestamp is not None:
        headers["Synthesia-Timestamp"] = timestamp
    return client.post("/webhooks/synthesia", content=body, headers=headers)


class TestVerifySynthesiaSignature:
    ts = "1700000000"

    def test_accepts_valid_signature(self):
        assert verify_synthesia_signature(BODY, sign(BODY, self.ts), self.ts, SECRET)

    def test_matches_synthesia_doc_sample(self):
        # Synthesia's own sample: ".".join((timestamp, body_str)), hexdigest
        message = ".".join((self.ts, BODY.decode("utf-8")))
        doc_sig = hmac.new(SECRET.encode("utf-8"), message.encode("utf-8"), hashlib.sha256).hexdigest()
        assert verify_synthesia_signature(BODY, doc_sig, self.ts, SECRET)

    def test_rejects_other_secret_timestamp_or_body(self):
        assert not verify_synthesia_signature(BODY, sign(BODY, self.ts, "wrong_secret"), self.ts, SECRET)
        assert not verify_synthesia_signature(BODY, sign(BODY, self.ts), "1700000001", SECRET)
        tampered = json.dumps(FAILED_EVENT).encode()
        assert not verify_synthesia_signature(tampered, sign(BODY, self.ts), self.ts, SECRET)

    def test_rejects_signature_without_separator(self):
        no_sep = hmac.new(SECRET.encode(), self.ts.encode() + BODY, hashlib.sha256).hexdigest()
        assert not verify_synthesia_signature(BODY, no_sep, self.ts, SECRET)

    def test_rejects_missing_values(self):
        sig = sign(BODY, self.ts)
        assert not verify_synthesia_signature(BODY, None, self.ts, SECRET)
        assert not verify_synthesia_signature(BODY, "", self.ts, SECRET)
        assert not verify_synthesia_signature(BODY, sig, None, SECRET)
        assert not verify_synthesia_signature(BODY, sig, "", SECRET)
        assert not verify_synthesia_signature(BODY, sig, self.ts, None)
        assert not verify_synthesia_signature(BODY, sig, self.ts, "")

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY, self.ts)
        assert not verify_synthesia_signature(BODY, sig[:-1], self.ts, SECRET)
        assert not verify_synthesia_signature(BODY, sig + "0", self.ts, SECRET)
        assert not verify_synthesia_signature(BODY, sig[:63] + "g", self.ts, SECRET)
        assert not verify_synthesia_signature(BODY, "sha256=" + sig, self.ts, SECRET)
        assert not verify_synthesia_signature(BODY, sig + "," + sig, self.ts, SECRET)
        assert not verify_synthesia_signature(BODY, sig + "\n", self.ts, SECRET)
        assert not verify_synthesia_signature(BODY, sig.upper(), self.ts, SECRET)
        assert not verify_synthesia_signature(BODY, "é" * 64, self.ts, SECRET)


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
    def test_valid_video_completed(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_valid_video_failed(self):
        assert send(json.dumps(FAILED_EVENT).encode()).status_code == 200

    def test_unknown_event_type_acknowledged(self):
        assert send(json.dumps({"type": "something.new", "data": {}}).encode()).status_code == 200

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "type": "video.completed",  "data": { "id": "1234-abcd", "title": "Héllo, Wörld!" } }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, timestamp="1602512112").status_code == 200

    def test_tampered_body(self):
        ts = now_seconds()
        assert send(json.dumps(FAILED_EVENT).encode(), timestamp=ts, signature=sign(BODY, ts)).status_code == 401

    def test_wrong_secret(self):
        ts = now_seconds()
        assert send(BODY, timestamp=ts, signature=sign(BODY, ts, "wrong_secret")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-hex").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_timestamp(self):
        assert send(BODY, timestamp=None, signature=sign(BODY, "")).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_stale_timestamp_rejected_even_when_signed(self):
        stale = str(int(time.time()) - 3600)
        assert send(BODY, timestamp=stale).status_code == 401
