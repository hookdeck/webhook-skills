import base64
import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, parse_teamtailor_signature, verify_teamtailor_signature

# Synthetic signature key: Teamtailor generates the real one when you add the webhook
SECRET = "test_teamtailor_signature_key"
TIMESTAMP = "1701234567"
ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

# Payloads based on the examples in Teamtailor's company webhooks docs
CANDIDATE_CREATE = {
    "payload": {
        "event_name": "candidate.create",
        "data": {"id": "42", "type": "candidates", "attributes": {"first-name": "Ada", "last-name": "Lovelace", "email": "ada@example.com"}},
    }
}
JOB_UPDATE = {
    "payload": {
        "event_name": "job.update",
        "data": {"id": "2", "type": "jobs", "attributes": {"title": "IT Designer 1", "status": "archived"}},
    }
}
APPLICATION_CREATE = {
    "payload": {"event_name": "job_application.create", "data": {"id": "1001", "type": "job-applications", "attributes": {}}}
}
AUDIT_EVENT = {
    "payload": {
        "event_name": "audit_event.create",
        "id": 143,
        "action": "update",
        "actor_label": "Jane Doe",
        "source_type": "job",
        "source_id": 42,
        "timestamp": "2026-11-21T15:47:46.573+01:00",
    }
}


@pytest.fixture(autouse=True)
def secret(monkeypatch):
    monkeypatch.setenv("TEAMTAILOR_WEBHOOK_SECRET", SECRET)


@pytest.fixture
def client():
    return TestClient(app)


def b64(value: str) -> str:
    return base64.b64encode(value.encode()).decode()


def hex_of(body: bytes, key: str = SECRET, timestamp: str = TIMESTAMP) -> str:
    return hmac.new(key.encode(), timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()


def sign(body: bytes, key: str = SECRET, timestamp: str = TIMESTAMP) -> str:
    """v2: TT-Signature = base64("t=<t>,v2=" + hex(HMAC-SHA256(key, "<t>.<raw body>")))."""
    return b64(f"t={timestamp},v2={hex_of(body, key, timestamp)}")


def send(client, body, signature="auto", content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = sign(raw)
    if signature is not None:
        headers["tt-signature"] = signature
    return client.post("/webhooks/teamtailor", content=raw, headers=headers)


class TestValidEvents:
    def test_candidate_create(self, client, capsys):
        res = send(client, CANDIDATE_CREATE)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert "candidate.create: candidate 42 ada@example.com" in capsys.readouterr().out

    def test_job_application_and_audit_events(self, client, capsys):
        assert send(client, JOB_UPDATE).status_code == 200
        assert send(client, APPLICATION_CREATE).status_code == 200
        assert send(client, AUDIT_EVENT).status_code == 200
        out = capsys.readouterr().out
        assert 'job.update: job 2 "IT Designer 1" (archived)' in out
        assert "job_application.create: job application 1001" in out
        assert "audit_event.create: update job 42 by Jane Doe" in out

    def test_documented_example_header(self):
        # From Teamtailor's docs (the hex there is shortened, so it is not a valid 64-character digest)
        documented = "dD0xNzAxMjM0NTY3LHYyPWFiY2RlZjEyMzQ1Njc4OTBhYmNkZWYxMjM0NTY3ODkwYWJjZGVmMTIzNDU2Nzg5MA=="
        assert base64.b64decode(documented) == b"t=1701234567,v2=abcdef1234567890abcdef1234567890abcdef1234567890"
        assert parse_teamtailor_signature(documented) is None
        assert parse_teamtailor_signature(b64(f"t=1701234567,v2={'ab' * 32}")) == ("1701234567", "ab" * 32)

    def test_exact_bytes(self, client):
        raw = '{\n  "payload": {"event_name": "candidate.update",   "data": {"id": "1", "attributes": {"email": "zoë@example.com ☃"}}}\n}'.encode()
        assert send(client, raw).status_code == 200

    def test_any_content_type(self, client):
        assert send(client, CANDIDATE_CREATE, content_type="text/plain").status_code == 200

    def test_unhandled_event(self, client, capsys):
        assert send(client, {"payload": {"event_name": "something.new"}}).status_code == 200
        assert "Unhandled Teamtailor event: something.new" in capsys.readouterr().out


class TestRejected:
    def test_missing_signature(self, client):
        assert send(client, CANDIDATE_CREATE, signature=None).status_code == 401

    def test_wrong_key(self, client):
        raw = json.dumps(CANDIDATE_CREATE).encode()
        assert send(client, raw, signature=sign(raw, key="another-key")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(CANDIDATE_CREATE).encode()
        assert send(client, raw.replace(b"ada@", b"eve@"), signature=sign(raw)).status_code == 401

    def test_changed_timestamp(self, client):
        raw = json.dumps(CANDIDATE_CREATE).encode()
        assert send(client, raw, signature=b64(f"t=1701234568,v2={hex_of(raw)}")).status_code == 401

    def test_v1_signature(self, client):
        raw = json.dumps(CANDIDATE_CREATE).encode()
        v1 = b64(hmac.new(SECRET.encode(), b"42", hashlib.sha256).hexdigest())
        assert send(client, raw, signature=v1).status_code == 401

    @pytest.mark.parametrize(
        "make_header",
        [
            lambda h, good: "",
            lambda h, good: f"t={TIMESTAMP},v2={h}",
            lambda h, good: good.rstrip("="),
            lambda h, good: good + "AAAA",
            lambda h, good: good[:4] + "*" + good[5:],
            lambda h, good: "-" + good[1:],
            lambda h, good: b64(f"t={TIMESTAMP},v2={h.upper()}"),
            lambda h, good: b64(f"t={TIMESTAMP},v2={h[:-1]}"),
            lambda h, good: b64(f"t={TIMESTAMP},v2={h}0"),
            lambda h, good: b64(f"v2={h},t={TIMESTAMP}"),
            lambda h, good: b64(f"t={TIMESTAMP}, v2={h}"),
            lambda h, good: b64(f"t={TIMESTAMP},v1={h}"),
            lambda h, good: b64(f"t=-1,v2={h}"),
            lambda h, good: b64(f"t=12a,v2={h}"),
            lambda h, good: b64(f"t=,v2={h}"),
            lambda h, good: b64(f"t={TIMESTAMP},v2={h}\n"),
            lambda h, good: base64.b64encode(f"t=١٢٣,v2={h}".encode()).decode(),  # non-ASCII digits
        ],
    )
    def test_malformed_header(self, client, make_header):
        raw = json.dumps(CANDIDATE_CREATE).encode()
        assert send(client, raw, signature=make_header(hex_of(raw), sign(raw))).status_code == 401


class TestBodyHandling:
    def test_invalid_json(self, client):
        assert send(client, b"not json").status_code == 400

    @pytest.mark.parametrize("raw", [b"null", b"[1,2]", b"42", b'"text"', b"{}", b'{"payload":"x"}'])
    def test_non_object_body(self, client, raw):
        assert send(client, raw).status_code == 400

    @pytest.mark.parametrize(
        "body",
        [
            {"payload": {"event_name": "candidate.create", "data": "x"}},
            {"payload": {"event_name": "job.update", "data": {"id": {}, "attributes": []}}},
            {"payload": {"event_name": 7}},
            {"payload": {"event_name": "audit_event.create", "action": None, "source_id": []}},
        ],
    )
    def test_wrong_typed_fields(self, client, body):
        assert send(client, body).status_code == 200

    def test_unconfigured_key(self, client, monkeypatch):
        monkeypatch.delenv("TEAMTAILOR_WEBHOOK_SECRET")
        assert send(client, CANDIDATE_CREATE).status_code == 500


def test_non_canonical_base64():
    good = b64(f"t={TIMESTAMP},v2={'ab' * 32}")  # 80 bytes: ends with "="
    assert parse_teamtailor_signature(good) is not None
    # The character before "=" carries 2 unused bits: setting them gives the same bytes
    last = len(good) - 2
    stray = good[:last] + ALPHABET[ALPHABET.index(good[last]) | 1] + good[last + 1 :]
    assert stray != good
    assert base64.b64decode(stray) == base64.b64decode(good)
    assert parse_teamtailor_signature(stray) is None
    assert verify_teamtailor_signature(b"{}", sign(b"{}"), SECRET) is True
