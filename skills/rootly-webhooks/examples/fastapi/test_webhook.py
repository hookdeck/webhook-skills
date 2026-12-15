import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

# Rootly generates the endpoint's signing secret; any string works for tests.
SECRET = "rootly_test_secret"
os.environ["ROOTLY_WEBHOOK_SECRET"] = SECRET
os.environ.pop("ROOTLY_WEBHOOK_TOLERANCE_SECONDS", None)

from main import (  # noqa: E402
    app,
    is_timestamp_fresh,
    parse_rootly_signature,
    verify_rootly_signature,
)

client = TestClient(app)

# Trimmed from the incident.created example in Rootly's Event Payloads docs
INCIDENT_PAYLOAD = {
    "event": {
        "id": "9839c4ca-5e7b-416d-ad95-d09ae0c8eead",
        "type": "incident.created",
        "issued_at": "2022-11-27T19:44:33.633-08:00",
    },
    "data": {
        "id": "b7eed587-50e6-44fe-b010-7a2bb05d737a",
        "sequential_id": 19,
        "title": "Sparkling Frost",
        "slug": "sparkling-frost",
        "status": "started",
    },
}
BODY = json.dumps(INCIDENT_PAYLOAD).encode()


def sign(body: bytes, timestamp: str, key: str = SECRET) -> str:
    """hex(HMAC-SHA256(secret, t + rawBody)), no separator."""
    return hmac.new(key.encode(), timestamp.encode() + body, hashlib.sha256).hexdigest()


def header(body: bytes, timestamp: str = None, key: str = SECRET) -> str:
    if timestamp is None:
        timestamp = str(int(time.time()))
    return f"t={timestamp},v1={sign(body, timestamp, key)}"


def send(body: bytes, signature_header="__auto__", content_type="application/json"):
    headers = {"Content-Type": content_type}
    if signature_header == "__auto__":
        signature_header = header(body)
    if signature_header is not None:
        headers["X-Rootly-Signature"] = signature_header
    return client.post("/webhooks/rootly", content=body, headers=headers)


def test_fixed_vector():
    # Computed independently with:
    # printf '%s' '1700000000{"event":{"id":"9839c4ca-5e7b-416d-ad95-d09ae0c8eead","type":"incident.created"}}' \
    #   | openssl dgst -sha256 -hmac 'rootly_test_secret' -hex
    body = b'{"event":{"id":"9839c4ca-5e7b-416d-ad95-d09ae0c8eead","type":"incident.created"}}'
    value = "t=1700000000,v1=2f2165361531673b46e109755cfd26c0b038daaac6e4c3b5705bd2319b9bb985"
    assert verify_rootly_signature(body, value, "rootly_test_secret")


class TestParseRootlySignature:
    def test_parses_t_and_v1(self):
        assert parse_rootly_signature("t=1492774588,v1=abc") == ("1492774588", ["abc"])

    def test_collects_several_v1(self):
        assert parse_rootly_signature("t=1,v0=x,v1=a,v1=b") == ("1", ["a", "b"])

    @pytest.mark.parametrize(
        "value", [None, "", "v1=abc", "t=123", "t=abc,v1=abc", "t=1,t=2,v1=abc"]
    )
    def test_rejects_malformed(self, value):
        assert parse_rootly_signature(value) is None


class TestVerifyRootlySignature:
    ts = "1700000000"

    def test_valid(self):
        assert verify_rootly_signature(BODY, header(BODY, self.ts), SECRET)

    def test_uppercase_hex(self):
        assert verify_rootly_signature(BODY, f"t={self.ts},v1={sign(BODY, self.ts).upper()}", SECRET)

    def test_any_v1_matches(self):
        value = f"t={self.ts},v1={'0' * 64},v1={sign(BODY, self.ts)}"
        assert verify_rootly_signature(BODY, value, SECRET)

    def test_wrong_secret(self):
        assert not verify_rootly_signature(BODY, header(BODY, self.ts, "wrong_secret"), SECRET)

    def test_changed_timestamp(self):
        assert not verify_rootly_signature(BODY, f"t=1700000001,v1={sign(BODY, self.ts)}", SECRET)

    def test_tampered_body(self):
        assert not verify_rootly_signature(b"{}", header(BODY, self.ts), SECRET)

    def test_dot_separator_rejected(self):
        dotted = hmac.new(SECRET.encode(), f"{self.ts}.".encode() + BODY, hashlib.sha256).hexdigest()
        assert not verify_rootly_signature(BODY, f"t={self.ts},v1={dotted}", SECRET)

    def test_missing_secret(self):
        assert not verify_rootly_signature(BODY, header(BODY, self.ts), None)
        assert not verify_rootly_signature(BODY, header(BODY, self.ts), "")

    def test_malformed_signatures(self):
        sig = sign(BODY, self.ts)
        for bad in [sig[:-1], sig + "00", sig[:63] + "g", "sha256=" + sig]:
            assert not verify_rootly_signature(BODY, f"t={self.ts},v1={bad}", SECRET)
        assert not verify_rootly_signature(BODY, sig, SECRET)


class TestIsTimestampFresh:
    now = 1700000000

    def test_off_by_default(self):
        assert is_timestamp_fresh("1", None, self.now)
        assert is_timestamp_fresh("1", 0, self.now)

    def test_seconds_when_enabled(self):
        assert is_timestamp_fresh(str(self.now - 299), 300, self.now)
        assert not is_timestamp_fresh(str(self.now - 301), 300, self.now)
        assert not is_timestamp_fresh(str(self.now + 301), 300, self.now)


class TestWebhookEndpoint:
    def test_valid(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_raw_bytes_not_reserialized(self):
        raw = '{ "event": {"id": "e1", "type": "incident.created"},  "data": {"title": "Café outage"} }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, header(BODY, "1492774588")).status_code == 200

    def test_tampered_body(self):
        tampered = BODY.replace(b"Sparkling Frost", b"Tampered")
        assert send(tampered, header(BODY)).status_code == 401

    def test_wrong_secret(self):
        assert send(BODY, header(BODY, key="wrong_secret")).status_code == 401

    def test_malformed_header(self):
        assert send(BODY, "not-a-signature").status_code == 401

    def test_missing_header(self):
        assert send(BODY, None).status_code == 401

    def test_signed_non_json(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event_type",
        [
            "incident.created",
            "incident.updated",
            "incident.mitigated",
            "incident.resolved",
            "alert.created",
            "incident.cancelled",
            "genius_workflow_run.failed",
            "something.new",
        ],
    )
    def test_acknowledges_events(self, event_type):
        payload = {**INCIDENT_PAYLOAD, "event": {**INCIDENT_PAYLOAD["event"], "type": event_type}}
        assert send(json.dumps(payload).encode()).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("ROOTLY_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_accepted(self):
        assert send(BODY).status_code == 200

    def test_stale_rejected(self):
        stale = str(int(time.time()) - 3600)
        assert send(BODY, header(BODY, stale)).status_code == 401


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
