import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

# Chatwoot secrets are 24-character alphanumeric tokens, used as-is (UTF-8).
SECRET = "test_webhook_secret"
os.environ["CHATWOOT_WEBHOOK_SECRET"] = SECRET
os.environ.pop("CHATWOOT_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, verify_chatwoot_signature, is_timestamp_fresh  # noqa: E402

client = TestClient(app)

# Shape of a message_created payload (trimmed)
MESSAGE_PAYLOAD = {
    "event": "message_created",
    "id": 42,
    "content": "Hi",
    "message_type": "incoming",
    "content_type": "text",
    "private": False,
    "conversation": {"id": 7, "display_id": 7, "status": "open"},
    "sender": {"id": 1, "name": "contact-name", "type": "contact"},
    "account": {"id": 1, "name": "Chatwoot"},
}
BODY = json.dumps(MESSAGE_PAYLOAD).encode()


def sign(body: bytes, timestamp: str, key: str = SECRET) -> str:
    """Return sha256= + hex(HMAC-SHA256(secret, timestamp + "." + raw body))."""
    message = timestamp.encode("latin-1") + b"." + body
    return "sha256=" + hmac.new(key.encode(), message, hashlib.sha256).hexdigest()


def now_seconds() -> str:
    return str(int(time.time()))


def send(body: bytes, timestamp="__now__", signature="__auto__", content_type="application/json"):
    if timestamp == "__now__":
        timestamp = now_seconds()
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = sign(body, timestamp or "")
    if signature is not None:
        headers["X-Chatwoot-Signature"] = signature
    if timestamp is not None:
        headers["X-Chatwoot-Timestamp"] = timestamp
    return client.post("/webhooks/chatwoot", content=body, headers=headers)


class TestVerifyChatwootSignature:
    ts = "1700000000"

    def test_known_answer_vector(self):
        # printf '%s' '1700000000.{"event":"message_created","id":1,"content":"Hi"}' \
        #   | openssl dgst -sha256 -hmac 'test_webhook_secret' -hex
        body = b'{"event":"message_created","id":1,"content":"Hi"}'
        sig = "sha256=1036ea521283a9286f1d2a68090955573d46ca005dd6ae677e85e3c7e2cdf225"
        assert verify_chatwoot_signature(body, sig, self.ts, "test_webhook_secret")

    def test_accepts_valid_signature(self):
        assert verify_chatwoot_signature(BODY, sign(BODY, self.ts), self.ts, SECRET)

    def test_rejects_wrong_secret(self):
        assert not verify_chatwoot_signature(BODY, sign(BODY, self.ts, "wrong_secret"), self.ts, SECRET)

    def test_rejects_other_timestamp(self):
        assert not verify_chatwoot_signature(BODY, sign(BODY, self.ts), "1700000001", SECRET)

    def test_rejects_tampered_body(self):
        tampered = BODY.replace(b'"Hi"', b'"Bye"')
        assert not verify_chatwoot_signature(tampered, sign(BODY, self.ts), self.ts, SECRET)

    def test_rejects_missing_values(self):
        sig = sign(BODY, self.ts)
        assert not verify_chatwoot_signature(BODY, None, self.ts, SECRET)
        assert not verify_chatwoot_signature(BODY, "", self.ts, SECRET)
        assert not verify_chatwoot_signature(BODY, sig, None, SECRET)
        assert not verify_chatwoot_signature(BODY, sig, "", SECRET)
        assert not verify_chatwoot_signature(BODY, sig, self.ts, None)
        assert not verify_chatwoot_signature(BODY, sig, self.ts, "")

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY, self.ts)
        hex_part = sig[len("sha256="):]
        assert not verify_chatwoot_signature(BODY, hex_part, self.ts, SECRET)
        assert not verify_chatwoot_signature(BODY, sig[:-1], self.ts, SECRET)
        assert not verify_chatwoot_signature(BODY, sig + "0", self.ts, SECRET)
        assert not verify_chatwoot_signature(BODY, sig[:-1] + "g", self.ts, SECRET)
        assert not verify_chatwoot_signature(BODY, "sha256=" + hex_part.upper(), self.ts, SECRET)
        assert not verify_chatwoot_signature(BODY, f"{sig},{sig}", self.ts, SECRET)
        assert not verify_chatwoot_signature(BODY, sig + "\n", self.ts, SECRET)
        assert not verify_chatwoot_signature(BODY, "é" * 71, self.ts, SECRET)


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

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "event": "message_created",  "id": 42, "content": "héllo \\u00e9" }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, timestamp="1700000000").status_code == 200

    def test_tampered_body(self):
        ts = now_seconds()
        res = send(BODY.replace(b'"Hi"', b'"Bye"'), timestamp=ts, signature=sign(BODY, ts))
        assert res.status_code == 401

    def test_wrong_secret(self):
        ts = now_seconds()
        assert send(BODY, timestamp=ts, signature=sign(BODY, ts, "wrong_secret")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-a-signature").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_timestamp(self):
        assert send(BODY, timestamp=None, signature=sign(BODY, "")).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event",
        [
            "message_created", "message_updated", "conversation_created", "conversation_updated",
            "conversation_status_changed", "contact_created", "webwidget_triggered", "something_new",
        ],
    )
    def test_acknowledges_events(self, event):
        body = json.dumps({**MESSAGE_PAYLOAD, "event": event}).encode()
        assert send(body).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("CHATWOOT_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_stale_timestamp_rejected_even_when_signed(self):
        stale = str(int(time.time()) - 3600)
        assert send(BODY, timestamp=stale).status_code == 401
