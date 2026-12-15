import base64
import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, verify_dojo_signature

# Synthetic secret for most tests; Dojo's worked example uses its own published secret below
SECRET = "test_dojo_secret_value_123"

# Dojo's published worked example (docs.dojo.tech/development-resources/webhooks)
VECTOR_SECRET = "PDYkJQq6sESYHp_zJuTTBQ"
VECTOR_BODY = (
    b'{"id":"evt_hnnHxIKR_Uy6bhZCusCltw","event":"payment_intent.created","accountId":"acc_test",'
    b'"createdAt":"2022-02-01T13:07:41.8667859Z","data":{"paymentIntentId":"pi_vpwd4ooAPEqyNAQe4z89WQ",'
    b'"paymentStatus":"Created","captureMode":"Auto"}}'
)
VECTOR_SIGNATURE = (
    "sha256=4B-49-F8-FE-25-A7-E6-7D-00-4F-A7-9C-F8-0B-63-00-C7-77-B4-F2-2D-E5-E1-22-84-FA-04-18-50-A1-76-FD"
)

STATUS_UPDATED = {
    "id": "evt_status_1",
    "event": "payment_intent.status_updated",
    "accountId": "acc_test",
    "createdAt": "2026-06-08T13:07:41.8667859Z",
    "data": {"paymentIntentId": "pi_123", "paymentStatus": "Captured", "captureMode": "Auto"},
}
TERMINAL_STATUS = {
    "id": "evt_terminal_1",
    "event": "terminal_session.status_updated",
    "data": {"terminalSessionId": "ts_456", "state": "Authorized", "terminalId": "tm_1"},
}


@pytest.fixture(autouse=True)
def secret(monkeypatch):
    monkeypatch.setenv("DOJO_WEBHOOK_SECRET", SECRET)


@pytest.fixture
def client():
    return TestClient(app)


def sign(body: bytes, key: str = SECRET) -> str:
    """Dojo's format: "sha256=" + uppercase hex byte pairs joined by "-"."""
    digest = hmac.new(key.encode(), body, hashlib.sha256).digest()
    return "sha256=" + "-".join(f"{b:02X}" for b in digest)


def send(client, body, signature="auto", content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = sign(raw)
    if signature is not None:
        headers["Dojo-Signature"] = signature
    return client.post("/webhooks/dojo", content=raw, headers=headers)


class TestPublishedVector:
    def test_vector_signature(self):
        assert sign(VECTOR_BODY, VECTOR_SECRET) == VECTOR_SIGNATURE
        assert verify_dojo_signature(VECTOR_BODY, VECTOR_SIGNATURE, VECTOR_SECRET) is True

    def test_vector_through_the_endpoint(self, client, monkeypatch, capsys):
        monkeypatch.setenv("DOJO_WEBHOOK_SECRET", VECTOR_SECRET)
        res = send(client, VECTOR_BODY, signature=VECTOR_SIGNATURE)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert "payment_intent.created: payment intent pi_vpwd4ooAPEqyNAQe4z89WQ is Created" in capsys.readouterr().out

    def test_pretty_printed_vector_fails(self, client, monkeypatch):
        monkeypatch.setenv("DOJO_WEBHOOK_SECRET", VECTOR_SECRET)
        pretty = json.dumps(json.loads(VECTOR_BODY), indent=2).encode()
        assert send(client, pretty, signature=VECTOR_SIGNATURE).status_code == 401


class TestValidEvents:
    def test_status_updated(self, client, capsys):
        assert send(client, STATUS_UPDATED).status_code == 200
        assert "payment_intent.status_updated: payment intent pi_123 is Captured" in capsys.readouterr().out

    def test_terminal_session(self, client, capsys):
        assert send(client, TERMINAL_STATUS).status_code == 200
        assert "terminal_session.status_updated: terminal session ts_456 state Authorized" in capsys.readouterr().out

    def test_send_receipt_hyphenated(self, client, capsys):
        assert send(client, {**STATUS_UPDATED, "event": "payment_intent.send-receipt"}).status_code == 200
        assert "payment_intent.send-receipt: send a receipt for pi_123" in capsys.readouterr().out

    def test_unhandled_event(self, client, capsys):
        assert send(client, {"id": "evt_x", "event": "something.new"}).status_code == 200
        assert "Unhandled Dojo event: something.new" in capsys.readouterr().out

    @pytest.mark.parametrize("content_type", ["application/json", "text/plain"])
    def test_exact_bytes_any_content_type(self, client, content_type):
        raw = '{\n  "id": "evt_1",  "event": "payment_intent.created", "note": "café ☃"\n}'.encode()
        assert send(client, raw, content_type=content_type).status_code == 200


class TestSignatureRejection:
    @pytest.mark.parametrize("signature", [None, ""])
    def test_missing_or_empty(self, client, signature):
        assert send(client, STATUS_UPDATED, signature=signature).status_code == 401

    def test_wrong_secret(self, client):
        raw = json.dumps(STATUS_UPDATED).encode()
        assert send(client, raw, signature=sign(raw, "another-secret")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(STATUS_UPDATED).encode()
        assert send(client, raw.replace(b"Captured", b"Refunded"), signature=sign(raw)).status_code == 401

    def test_malformed_values(self, client):
        raw = json.dumps(STATUS_UPDATED).encode()
        good = sign(raw)
        digest = hmac.new(SECRET.encode(), raw, hashlib.sha256)
        malformed = [
            good[len("sha256="):],
            good.lower(),
            "sha256=" + digest.hexdigest().upper(),
            "sha256=" + digest.hexdigest(),
            "sha256=" + base64.b64encode(digest.digest()).decode(),
            good + "-00",
            good[:-3],
            "sha1=" + good[7:],
        ]
        for signature in malformed:
            assert send(client, raw, signature=signature).status_code == 401


class TestBodyHandling:
    @pytest.mark.parametrize("raw", [b"not json", b"null", b"[1,2]", b"42", b'"text"'])
    def test_invalid_or_non_object_json(self, client, raw):
        assert send(client, raw).status_code == 400

    def test_wrong_typed_fields_are_ignored(self, client):
        assert send(client, {"id": 5, "event": "payment_intent.created", "data": ["x"]}).status_code == 200

    def test_secret_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("DOJO_WEBHOOK_SECRET")
        assert send(client, STATUS_UPDATED).status_code == 500


class TestVerifyFunction:
    def test_rejects_bad_inputs_without_raising(self):
        assert verify_dojo_signature(VECTOR_BODY, None, VECTOR_SECRET) is False
        assert verify_dojo_signature(VECTOR_BODY, VECTOR_SIGNATURE + "\n", VECTOR_SECRET) is False
        assert verify_dojo_signature(VECTOR_BODY, "é" * 102, VECTOR_SECRET) is False
