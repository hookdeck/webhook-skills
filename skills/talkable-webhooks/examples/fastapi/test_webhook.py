import base64
import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient

from main import app, detect_action, verify_talkable_signature

# Synthetic webhook key
KEY = "test_talkable_webhook_key_8d1f"

# Known answers computed with Talkable's documented algorithm, using the key and body from
# Talkable's own examples (Talkable doesn't publish expected signatures)
DOCS_KEY = "my_webhook_secret"
DOCS_BODY = b'{"email":"person@example.com","site_id":"1"}'
DOCS_TIMESTAMP = "1762070400"
DOCS_SIGNATURE = "YmM0MmUyNjhjODVjNGEwNjcxZjk5NzUzNWU2NWYyZmU4NDJhOGM3MGU2YzI5ZDc5YmY0Y2I2YTY3NGVkZmE3OA=="
DOCS_TIMESTAMP_SIGNATURE = "ZGQ3YzkyMTgyMWJlZjAxOTdlZGYzMzBlOWU0NzVhZjczZTlhYjg2Nzc0MzdmN2E3N2Y4OWFkMmYzMDFhYzc4Nw=="

REFERRAL_STATUS_CHANGE = {
    "action": "referral_status_change",
    "site_id": "1",
    "referral_status": "approved",
    "advocate_email": "advocate@example.com",
    "friend_email": "friend@example.com",
}
SEND_REWARD = {"description": "Advocate reward", "amount": 10, "coupon_code": "THANKS10", "reason": "referral", "site_id": "1"}


@pytest.fixture(autouse=True)
def key(monkeypatch):
    monkeypatch.setenv("TALKABLE_WEBHOOK_KEY", KEY)
    monkeypatch.delenv("TALKABLE_REQUIRE_TIMESTAMP", raising=False)
    monkeypatch.delenv("TALKABLE_WEBHOOK_TOLERANCE_SECONDS", raising=False)


@pytest.fixture
def client():
    return TestClient(app)


def sign(message: bytes, key: str = KEY) -> str:
    """Talkable's scheme: base64 of the lowercase hex HMAC-SHA256 digest text."""
    return base64.b64encode(hmac.new(key.encode(), message, hashlib.sha256).hexdigest().encode()).decode()


def now() -> str:
    return str(int(time.time()))


def send(client, body, signature="auto", timestamp=None, content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = sign(f"{timestamp}.".encode() + raw if timestamp is not None else raw)
    if signature is not None:
        headers["X-Talkable-Signature"] = signature
    if timestamp is not None:
        headers["X-Talkable-Timestamp"] = timestamp
    return client.post("/webhooks/talkable", content=raw, headers=headers)


class TestKnownAnswers:
    def test_default_mode(self):
        assert sign(DOCS_BODY, DOCS_KEY) == DOCS_SIGNATURE
        assert verify_talkable_signature(DOCS_BODY, DOCS_SIGNATURE, None, DOCS_KEY) == (True, None)

    def test_timestamp_mode(self):
        assert sign(DOCS_TIMESTAMP.encode() + b"." + DOCS_BODY, DOCS_KEY) == DOCS_TIMESTAMP_SIGNATURE
        # No window by default: the documented (old) timestamp verifies today
        assert verify_talkable_signature(DOCS_BODY, DOCS_TIMESTAMP_SIGNATURE, DOCS_TIMESTAMP, DOCS_KEY) == (True, None)
        ts = int(DOCS_TIMESTAMP)
        args = (DOCS_BODY, DOCS_TIMESTAMP_SIGNATURE, DOCS_TIMESTAMP, DOCS_KEY)
        assert verify_talkable_signature(*args, tolerance_seconds=300, now=ts + 300) == (True, None)
        assert verify_talkable_signature(*args, tolerance_seconds=300, now=ts + 301) == (
            False,
            "Timestamp outside the tolerance window",
        )

    def test_through_the_endpoint(self, client, monkeypatch):
        monkeypatch.setenv("TALKABLE_WEBHOOK_KEY", DOCS_KEY)
        res = send(client, DOCS_BODY, signature=DOCS_SIGNATURE)
        assert res.status_code == 200
        assert res.json() == {"received": True}


class TestDefaultMode:
    def test_referral_status_change(self, client, capsys):
        assert send(client, REFERRAL_STATUS_CHANGE).status_code == 200
        out = capsys.readouterr().out
        assert "referral_status_change: approved (advocate advocate@example.com, friend friend@example.com)" in out

    def test_send_reward_detected_from_fields(self, client, capsys):
        assert send(client, SEND_REWARD).status_code == 200
        assert "send_reward: referral reward 10 coupon THANKS10" in capsys.readouterr().out

    def test_unclassified_body(self, client, capsys):
        assert send(client, {"site_id": "1", "email": "a@example.com"}).status_code == 200
        assert "Unhandled Talkable action: unknown" in capsys.readouterr().out

    @pytest.mark.parametrize("content_type", ["application/json", "text/plain"])
    def test_exact_bytes_any_content_type(self, client, content_type):
        raw = '{\n  "email": "café@example.com",   "site_id": "1"\n}'.encode()
        assert send(client, raw, content_type=content_type).status_code == 200

    @pytest.mark.parametrize("signature", [None, ""])
    def test_missing_or_empty(self, client, signature):
        assert send(client, SEND_REWARD, signature=signature).status_code == 401

    def test_wrong_key_and_tampered_body(self, client):
        raw = json.dumps(SEND_REWARD).encode()
        assert send(client, raw, signature=sign(raw, "another-key")).status_code == 401
        assert send(client, raw.replace(b"THANKS10", b"THANKS99"), signature=sign(raw)).status_code == 401

    def test_other_encodings(self, client):
        raw = json.dumps(SEND_REWARD).encode()
        digest = hmac.new(KEY.encode(), raw, hashlib.sha256)
        malformed = [
            base64.b64encode(digest.digest()).decode(),
            digest.hexdigest(),
            base64.b64encode(digest.hexdigest().upper().encode()).decode(),
            sign(raw)[:-2],
            sign(raw) + "x",
            "sha256=" + sign(raw),
        ]
        for signature in malformed:
            assert send(client, raw, signature=signature).status_code == 401

    def test_required_timestamp(self, client, monkeypatch):
        monkeypatch.setenv("TALKABLE_REQUIRE_TIMESTAMP", "true")
        assert send(client, SEND_REWARD).status_code == 401
        assert send(client, SEND_REWARD, timestamp=now()).status_code == 200


class TestTimestampMode:
    def test_fresh_timestamp(self, client):
        assert send(client, SEND_REWARD, timestamp=now()).status_code == 200

    def test_no_window_by_default(self, client, monkeypatch):
        old = str(int(time.time()) - 86400)
        assert send(client, SEND_REWARD, timestamp=old).status_code == 200
        monkeypatch.setenv("TALKABLE_WEBHOOK_TOLERANCE_SECONDS", "0")
        assert send(client, SEND_REWARD, timestamp=old).status_code == 200

    @pytest.mark.parametrize("offset", [-301, 301])
    def test_stale_or_future_with_configured_window(self, client, monkeypatch, offset):
        monkeypatch.setenv("TALKABLE_WEBHOOK_TOLERANCE_SECONDS", "300")
        assert send(client, SEND_REWARD, timestamp=str(int(time.time()) + offset)).status_code == 401

    def test_within_configured_window(self, client, monkeypatch):
        monkeypatch.setenv("TALKABLE_WEBHOOK_TOLERANCE_SECONDS", "300")
        assert send(client, SEND_REWARD, timestamp=str(int(time.time()) - 240)).status_code == 200
        # The window applies only when a timestamp is sent
        assert send(client, SEND_REWARD).status_code == 200

    @pytest.mark.parametrize("timestamp", ["1.5e9", "-1762070400", "1762070400abc", "0x10"])
    def test_non_digit_timestamp(self, client, timestamp):
        raw = json.dumps(SEND_REWARD).encode()
        signature = sign(timestamp.encode() + b"." + raw)
        assert send(client, raw, signature=signature, timestamp=timestamp).status_code == 401

    def test_signature_is_bound_to_the_timestamp(self, client):
        raw = json.dumps(SEND_REWARD).encode()
        current = int(time.time())
        assert send(client, raw, signature=sign(raw), timestamp=str(current)).status_code == 401
        assert send(client, raw, signature=sign(f"{current}.".encode() + raw)).status_code == 401
        other = sign(f"{current - 5}.".encode() + raw)
        assert send(client, raw, signature=other, timestamp=str(current)).status_code == 401


class TestBodyHandling:
    @pytest.mark.parametrize("raw", [b"not json", b"null", b"[1,2]", b"42", b'"text"'])
    def test_invalid_or_non_object_json(self, client, raw):
        assert send(client, raw).status_code == 400

    def test_wrong_typed_fields_are_ignored(self, client):
        weird = {"action": ["x"], "referral_status": {"a": 1}, "advocate_email": None}
        assert send(client, weird).status_code == 200

    def test_key_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("TALKABLE_WEBHOOK_KEY")
        assert send(client, SEND_REWARD).status_code == 500


class TestHelpers:
    def test_detect_action(self):
        assert detect_action({"action": "sync_signups", "reason": "x"}) == "sync_signups"
        assert detect_action({"referral_status": "approved"}) == "referral"
        assert detect_action({"refunded_at": "2026-01-01"}) == "refund"
        assert detect_action({"event_number": "A1"}) == "event"

    def test_verify_rejects_bad_inputs_without_raising(self):
        assert verify_talkable_signature(DOCS_BODY, None, None, DOCS_KEY)[0] is False
        assert verify_talkable_signature(DOCS_BODY, DOCS_SIGNATURE + "\n", None, DOCS_KEY)[0] is False
        assert verify_talkable_signature(DOCS_BODY, "é" * 88, None, DOCS_KEY)[0] is False
        assert verify_talkable_signature(DOCS_BODY, DOCS_SIGNATURE, "", DOCS_KEY)[0] is False
        assert verify_talkable_signature(DOCS_BODY, DOCS_SIGNATURE, "1762070400\n", DOCS_KEY)[0] is False
        # Non-ASCII digits pass str.isdigit() but not the ASCII-only pattern
        arabic_indic = "١٧٦٢٠٧٠٤٠٠"
        assert verify_talkable_signature(DOCS_BODY, DOCS_SIGNATURE, arabic_indic, DOCS_KEY, now=1762070400)[0] is False
