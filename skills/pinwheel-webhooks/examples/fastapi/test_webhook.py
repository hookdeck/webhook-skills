import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

# The key is the Pinwheel API secret, used as UTF-8 bytes
SECRET = "test_api_secret"
os.environ["PINWHEEL_WEBHOOK_SECRET"] = SECRET
os.environ.pop("PINWHEEL_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, verify_pinwheel_signature, is_timestamp_fresh  # noqa: E402

client = TestClient(app)

# Doc sample payload (direct_deposit_switch.added)
SWITCH_EVENT = {
    "event": "direct_deposit_switch.added",
    "event_id": "5a141122-4235-4fa1-bd76-0628573880b0",
    "payload": {
        "account_id": "449e7a5c-69d3-4b8a-aaaf-5c9b713ebc65",
        "platform_id": "fce3eee0-285b-496f-9b36-30e976194736",
        "platform_name": "Justworks",
        "end_user_id": "my_user_12345",
        "link_token_id": "4787acbc-11cf-4db3-998c-5ea7c4feebcd",
        "name": "direct_deposit_switch",
        "timestamp": "2021-01-12T02:36:01.287148+00:00",
        "outcome": "success",
        "params": {"action": "full_switch"},
    },
}
BODY = json.dumps(SWITCH_EVENT).encode()


def sign(body: bytes, timestamp: str, key: str = SECRET) -> str:
    """"v2=" + hex(HMAC-SHA256(key, "v2:" + timestamp + ":" + rawBody))."""
    message = f"v2:{timestamp}:".encode("utf-8") + body
    return "v2=" + hmac.new(key.encode("utf-8"), message, hashlib.sha256).hexdigest()


def now_seconds() -> str:
    return str(int(time.time()))


def send(body: bytes, timestamp="__now__", signature="__auto__", content_type="application/json"):
    if timestamp == "__now__":
        timestamp = now_seconds()
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = sign(body, timestamp or "")
    if signature is not None:
        headers["x-pinwheel-signature"] = signature
    if timestamp is not None:
        headers["x-timestamp"] = timestamp
    return client.post("/webhooks/pinwheel", content=body, headers=headers)


class TestVerifyPinwheelSignature:
    ts = "1609205925"

    def test_known_answer_vector(self):
        # timestamp 860860860, key TEST_KEY; computed independently with openssl
        raw = b'{"event":"income.added","event_id":"5a141122-4235-4fa1-bd76-0628573880b0","payload":{}}'
        sig = "v2=5512ea94faaf8239bfe8ecc9472aeb48f870f24a5bc9563703276788fdd7c699"
        assert verify_pinwheel_signature(raw, sig, "860860860", "TEST_KEY")
        assert not verify_pinwheel_signature(raw, sig, "860860861", "TEST_KEY")

    def test_accepts_valid_signature(self):
        sig = sign(BODY, self.ts)
        assert verify_pinwheel_signature(BODY, sig, self.ts, SECRET)
        assert verify_pinwheel_signature(BODY, "v2=" + sig[3:].upper(), self.ts, SECRET)

    def test_rejects_other_secret_timestamp_or_body(self):
        assert not verify_pinwheel_signature(BODY, sign(BODY, self.ts, "other"), self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, sign(BODY, self.ts), "1609205926", SECRET)
        assert not verify_pinwheel_signature(b"{}", sign(BODY, self.ts), self.ts, SECRET)

    def test_rejects_missing_trailing_colon(self):
        wrong = "v2=" + hmac.new(SECRET.encode(), f"v2:{self.ts}".encode() + BODY, hashlib.sha256).hexdigest()
        assert not verify_pinwheel_signature(BODY, wrong, self.ts, SECRET)

    def test_rejects_missing_values(self):
        sig = sign(BODY, self.ts)
        assert not verify_pinwheel_signature(BODY, None, self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, "", self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, sig, None, SECRET)
        assert not verify_pinwheel_signature(BODY, sig, "", SECRET)
        assert not verify_pinwheel_signature(BODY, sig, self.ts, None)
        assert not verify_pinwheel_signature(BODY, sig, self.ts, "")

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY, self.ts)
        hex_digest = sig[3:]
        assert not verify_pinwheel_signature(BODY, hex_digest, self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, "v1=" + hex_digest, self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, "V2=" + hex_digest, self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, sig[:-1], self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, sig + "0", self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, sig[:-1] + "g", self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, f"{sig},{sig}", self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, sig + "\n", self.ts, SECRET)
        assert not verify_pinwheel_signature(BODY, "v2=" + "é" * 64, self.ts, SECRET)

    def test_non_text_body(self):
        binary = bytes([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46])
        assert verify_pinwheel_signature(binary, sign(binary, self.ts), self.ts, SECRET)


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
        raw = '{ "payload": {"account_id": "449e7a5c",  "outcome": "success"}, "event": "income.added", "event_id": "e1", "note": "paid 💸 héllo" }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, timestamp="1609205925").status_code == 200

    def test_tampered_body(self):
        ts = now_seconds()
        tampered = BODY.replace(b"full_switch", b"partial_switch")
        assert send(tampered, timestamp=ts, signature=sign(BODY, ts)).status_code == 401

    def test_wrong_secret(self):
        ts = now_seconds()
        assert send(BODY, timestamp=ts, signature=sign(BODY, ts, "wrong_secret")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="v2=not-hex").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_timestamp(self):
        assert send(BODY, timestamp=None, signature=sign(BODY, "")).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event",
        [
            "account.added", "direct_deposit_switch.added", "income.added", "employment.added",
            "paystubs.added", "identity.added", "something.new",
        ],
    )
    def test_acknowledges_events(self, event):
        body = json.dumps({**SWITCH_EVENT, "event": event}).encode()
        assert send(body).status_code == 200

    def test_acknowledges_error_outcome(self):
        errored = {**SWITCH_EVENT, "payload": {**SWITCH_EVENT["payload"], "outcome": "error", "error_code": "x"}}
        assert send(json.dumps(errored).encode()).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("PINWHEEL_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_stale_timestamp_rejected_even_when_signed(self):
        stale = str(int(time.time()) - 3600)
        assert send(BODY, timestamp=stale).status_code == 401
