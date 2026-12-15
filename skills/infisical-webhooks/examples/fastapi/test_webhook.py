import base64
import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, verify_infisical_signature

# Synthetic secret key: Infisical uses whatever string you enter as the webhook's secret key
SECRET = "test_infisical_secret_key"
TIMESTAMP = 1787222520000

# Payloads based on the examples in Infisical's webhook docs
SECRETS_MODIFIED = {
    "event": "secrets.modified",
    "project": {
        "workspaceId": "proj_123",
        "projectId": "proj_123",
        "projectName": "payments",
        "environment": "prod",
        "environmentName": "Production",
        "secretPath": "/backend",
        "changedBy": "jane@example.com",
        "changedByActorType": "user",
    },
    "timestamp": TIMESTAMP,
}
ROTATION_FAILED = {
    "event": "secrets.rotation-failed",
    "project": {"projectId": "proj_123", "environment": "prod", "rotationName": "db-password", "errorMessage": "timeout"},
    "timestamp": TIMESTAMP,
}
TEST_EVENT = {
    "event": "test",
    "project": {"workspaceId": "proj_123", "projectId": "proj_123", "environment": "dev", "secretPath": "/"},
    "timestamp": TIMESTAMP,
}


@pytest.fixture(autouse=True)
def secret(monkeypatch):
    monkeypatch.setenv("INFISICAL_WEBHOOK_SECRET", SECRET)


@pytest.fixture
def client():
    return TestClient(app)


def hex_digest(body: bytes, key: str = SECRET) -> str:
    return hmac.new(key.encode(), body, hashlib.sha256).hexdigest()


def sign(body: bytes, key: str = SECRET, timestamp: int = TIMESTAMP) -> str:
    """Infisical signs only the raw body: "t=<ms>;" + hex(HMAC-SHA256(secret key, body))."""
    return f"t={timestamp};{hex_digest(body, key)}"


def send(client, body, signature="auto", content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = sign(raw)
    if signature is not None:
        headers["x-infisical-signature"] = signature
    return client.post("/webhooks/infisical", content=raw, headers=headers)


class TestValidEvents:
    def test_secrets_modified(self, client, capsys):
        res = send(client, SECRETS_MODIFIED)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert "secrets.modified: prod /backend changed by jane@example.com" in capsys.readouterr().out

    def test_rotation_failed_and_test_event(self, client, capsys):
        assert send(client, ROTATION_FAILED).status_code == 200
        assert send(client, TEST_EVENT).status_code == 200
        out = capsys.readouterr().out
        assert "secrets.rotation-failed: db-password (timeout)" in out
        assert "Infisical test webhook received" in out

    def test_timestamp_is_not_signed(self, client):
        raw = json.dumps(SECRETS_MODIFIED).encode()
        assert send(client, raw, signature=sign(raw, timestamp=1)).status_code == 200

    def test_exact_bytes(self, client):
        raw = '{\n  "event": "secrets.modified",  "project": {"environment": "dév ☃"}\n}'.encode()
        assert send(client, raw).status_code == 200

    def test_any_content_type(self, client):
        assert send(client, TEST_EVENT, content_type="text/plain").status_code == 200

    def test_unhandled_event(self, client, capsys):
        assert send(client, {"event": "something.new"}).status_code == 200
        assert "Unhandled Infisical event: something.new" in capsys.readouterr().out


class TestRejected:
    def test_missing_signature(self, client):
        # A webhook without a secret key sends no header at all
        assert send(client, SECRETS_MODIFIED, signature=None).status_code == 401

    def test_wrong_secret(self, client):
        raw = json.dumps(SECRETS_MODIFIED).encode()
        assert send(client, raw, signature=sign(raw, key="another-secret")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(SECRETS_MODIFIED).encode()
        tampered = raw.replace(b"/backend", b"/frontend")
        assert send(client, tampered, signature=sign(raw)).status_code == 401

    @pytest.mark.parametrize(
        "make_header",
        [
            lambda h, raw: "",
            lambda h, raw: h,
            lambda h, raw: f"t={TIMESTAMP},{h}",
            lambda h, raw: f"t={TIMESTAMP};{h.upper()}",
            lambda h, raw: f"t={TIMESTAMP};{h[:-1]}",
            lambda h, raw: f"t={TIMESTAMP};{h}0",
            lambda h, raw: f"t=-1;{h}",
            lambda h, raw: f"t=12a;{h}",
            lambda h, raw: f"t=;{h}",
            lambda h, raw: f"t=1e3;{h}",
            lambda h, raw: f"t={TIMESTAMP};sha256={h}",
            lambda h, raw: f"t={TIMESTAMP};"
            + base64.b64encode(hmac.new(SECRET.encode(), raw, hashlib.sha256).digest()).decode(),
        ],
    )
    def test_malformed_header(self, client, make_header):
        raw = json.dumps(SECRETS_MODIFIED).encode()
        assert send(client, raw, signature=make_header(hex_digest(raw), raw)).status_code == 401


class TestBodyHandling:
    def test_invalid_json(self, client):
        assert send(client, b"not json").status_code == 400

    @pytest.mark.parametrize("raw", [b"null", b"[1,2]", b"42", b'"text"'])
    def test_non_object_body(self, client, raw):
        assert send(client, raw).status_code == 400

    def test_wrong_typed_fields(self, client):
        weird = {"event": "secrets.modified", "project": {"environment": 7, "secretPath": ["x"], "changedBy": None}}
        assert send(client, weird).status_code == 200
        assert send(client, {"event": "honey-token.triggered", "honeyToken": "x"}).status_code == 200

    def test_unconfigured_secret(self, client, monkeypatch):
        monkeypatch.delenv("INFISICAL_WEBHOOK_SECRET")
        assert send(client, SECRETS_MODIFIED).status_code == 500


def test_verify_function():
    body = b'{"event":"test"}'
    assert verify_infisical_signature(body, sign(body), SECRET) is True
    assert verify_infisical_signature(body, None, SECRET) is False
    assert verify_infisical_signature(body, sign(body) + "\n", SECRET) is False
    # Non-ASCII digits are not digits here
    assert verify_infisical_signature(body, f"t=١٢٣;{hex_digest(body)}", SECRET) is False
