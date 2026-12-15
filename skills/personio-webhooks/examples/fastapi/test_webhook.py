import calendar
import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

# Personio-generated secrets are 64 lowercase hex characters, used verbatim as the key
SECRET = "b7c1e0f4a9d3268e5f0a7b1c4d9e2f6083a5c7e9b1d3f5a7c9e1b3d5f7a9c1e3"
os.environ["PERSONIO_WEBHOOK_SECRET"] = SECRET
os.environ.pop("PERSONIO_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, is_timestamp_fresh, verify_personio_signature  # noqa: E402

client = TestClient(app)

# Personio's published test vector (developer.personio.de/reference/webhooks)
VECTOR = {
    "secret": "5e54aea2f2746789e0a569d6208f2cf40944b3ba262f344628816bd8ea20dc28",
    "timestamp": "2026-06-24T15:00:00Z",
    "body": b'{"event":"ping"}',
    "signature": "a8bf1302902ef5eb7e215be6609aa86462adeb7cbc378811801fea691e0f064d",
}

# Doc example payload (person.created)
PERSON_PAYLOAD = {
    "company_id": "121315",
    "occurred_at": "2024-02-05T18:07:02.069Z",
    "payload": {"person": {"id": "343536"}},
    "meta": {},
    "event_name": "person.created",
}
BODY = json.dumps(PERSON_PAYLOAD).encode()

EVENTS = [
    "person.created", "person.updated", "person.deleted",
    "employment.created", "employment.updated", "employment.updated.cost-centers",
    "employment.deleted", "employment.started", "employment.terminated",
    "absence-period.created", "absence-period.updated.status", "absence-period.updated.timerange",
    "absence-period.deleted", "attendance-period.created", "attendance-period.updated",
    "attendance-period.deleted", "document.created", "document.updated", "document.deleted",
    "document.signed", "ping", "something.new",
]


def sign(body: bytes, timestamp: str, key: str = SECRET) -> str:
    """hex(HMAC-SHA256(secret, f"{timestamp}.{body}"))."""
    return hmac.new(key.encode(), b"".join([timestamp.encode("latin-1"), b".", body]), hashlib.sha256).hexdigest()


def iso(epoch: float) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(epoch))


def send(body: bytes, timestamp="__now__", signature="__auto__", content_type="application/json"):
    if timestamp == "__now__":
        timestamp = iso(time.time())
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = sign(body, timestamp or "")
    if signature is not None:
        headers["X-Personio-Webhook-Signature"] = signature
    if timestamp is not None:
        headers["X-Personio-Webhook-Timestamp"] = timestamp
    return client.post("/webhooks/personio", content=body, headers=headers)


class TestVerifyPersonioSignature:
    ts = "2026-06-24T15:00:00Z"

    def test_matches_published_test_vector(self):
        assert sign(VECTOR["body"], VECTOR["timestamp"], VECTOR["secret"]) == VECTOR["signature"]
        assert verify_personio_signature(
            VECTOR["body"], VECTOR["signature"], VECTOR["timestamp"], VECTOR["secret"]
        )

    def test_accepts_valid_signature(self):
        assert verify_personio_signature(BODY, sign(BODY, self.ts), self.ts, SECRET)

    def test_accepts_any_entry_of_rotation_list(self):
        other = sign(BODY, self.ts, "retiring-secret-value-0123456789abcdef")
        assert verify_personio_signature(BODY, f"{other},{sign(BODY, self.ts)}", self.ts, SECRET)
        assert verify_personio_signature(BODY, f"{sign(BODY, self.ts)},{other}", self.ts, SECRET)

    def test_rejects_other_secret_timestamp_or_body(self):
        assert not verify_personio_signature(BODY, sign(BODY, self.ts, "other"), self.ts, SECRET)
        assert not verify_personio_signature(BODY, sign(BODY, self.ts), "2026-06-24T15:00:01Z", SECRET)
        assert not verify_personio_signature(b"{}", sign(BODY, self.ts), self.ts, SECRET)

    def test_uses_secret_verbatim_not_hex_decoded(self):
        wrong = hmac.new(
            bytes.fromhex(VECTOR["secret"]),
            VECTOR["timestamp"].encode() + b"." + VECTOR["body"],
            hashlib.sha256,
        ).hexdigest()
        assert not verify_personio_signature(VECTOR["body"], wrong, VECTOR["timestamp"], VECTOR["secret"])

    def test_rejects_missing_values(self):
        sig = sign(BODY, self.ts)
        assert not verify_personio_signature(BODY, None, self.ts, SECRET)
        assert not verify_personio_signature(BODY, "", self.ts, SECRET)
        assert not verify_personio_signature(BODY, sig, None, SECRET)
        assert not verify_personio_signature(BODY, sig, "", SECRET)
        assert not verify_personio_signature(BODY, sig, self.ts, None)
        assert not verify_personio_signature(BODY, sig, self.ts, "")

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY, self.ts)
        assert not verify_personio_signature(BODY, sig[:-1], self.ts, SECRET)
        assert not verify_personio_signature(BODY, sig + "0", self.ts, SECRET)
        assert not verify_personio_signature(BODY, sig.upper(), self.ts, SECRET)
        assert not verify_personio_signature(BODY, "sha256=" + sig, self.ts, SECRET)
        assert not verify_personio_signature(BODY, " " + sig, self.ts, SECRET)
        assert not verify_personio_signature(BODY, "z" * 64, self.ts, SECRET)
        assert not verify_personio_signature(BODY, ",", self.ts, SECRET)
        assert not verify_personio_signature(BODY, "é" * 64, self.ts, SECRET)

    def test_uses_timestamp_header_exactly_as_received(self):
        assert not verify_personio_signature(BODY, sign(BODY, self.ts), "2026-06-24T15:00:00.000Z", SECRET)


class TestIsTimestampFresh:
    now = float(calendar.timegm((2026, 6, 24, 15, 0, 0)))

    def test_off_by_default(self):
        assert is_timestamp_fresh("2020-01-01T00:00:00Z", None, self.now)
        assert is_timestamp_fresh("2020-01-01T00:00:00Z", 0, self.now)

    def test_checks_iso_timestamp_when_enabled(self):
        assert is_timestamp_fresh("2026-06-24T14:55:01Z", 300, self.now)
        assert not is_timestamp_fresh("2026-06-24T14:54:59Z", 300, self.now)
        assert not is_timestamp_fresh("2026-06-24T15:05:01Z", 300, self.now)
        assert not is_timestamp_fresh("1782313200", 300, self.now)
        assert not is_timestamp_fresh("2026-06-24T15:00:00+00:00", 300, self.now)
        assert not is_timestamp_fresh(None, 300, self.now)


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_published_test_vector(self, monkeypatch):
        monkeypatch.setenv("PERSONIO_WEBHOOK_SECRET", VECTOR["secret"])
        res = send(VECTOR["body"], timestamp=VECTOR["timestamp"], signature=VECTOR["signature"])
        assert res.status_code == 200

    def test_rotation_either_secret_verifies(self):
        ts = iso(time.time())
        res = send(BODY, timestamp=ts, signature=f"{sign(BODY, ts, 'new-secret')},{sign(BODY, ts)}")
        assert res.status_code == 200

    def test_raw_bytes_whatever_the_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bodies_that_would_not_survive_reserialization(self):
        raw = '{ "company_id": "121315",  "event_name": "person.updated", "payload": {"person": {"id": "343536"}}, "note": "Müller" }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamps_accepted_by_default(self):
        assert send(BODY, timestamp="2024-02-05T18:07:02Z").status_code == 200

    def test_tampered_body(self):
        ts = iso(time.time())
        res = send(BODY.replace(b"343536", b"999999"), timestamp=ts, signature=sign(BODY, ts))
        assert res.status_code == 401

    def test_wrong_secret(self):
        ts = iso(time.time())
        assert send(BODY, timestamp=ts, signature=sign(BODY, ts, "wrong-secret")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-hex").status_code == 401

    def test_missing_signature_header(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_timestamp_header(self):
        assert send(BODY, timestamp=None, signature=sign(BODY, "")).status_code == 401

    def test_signed_body_that_is_not_json(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize("event_name", EVENTS)
    def test_acknowledges_events(self, event_name):
        assert send(json.dumps({**PERSON_PAYLOAD, "event_name": event_name}).encode()).status_code == 200

    def test_tolerance_accepts_fresh_timestamp(self, monkeypatch):
        monkeypatch.setenv("PERSONIO_WEBHOOK_TOLERANCE_SECONDS", "300")
        assert send(BODY).status_code == 200

    def test_tolerance_rejects_stale_timestamp(self, monkeypatch):
        monkeypatch.setenv("PERSONIO_WEBHOOK_TOLERANCE_SECONDS", "300")
        assert send(BODY, timestamp=iso(time.time() - 3600)).status_code == 401


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
