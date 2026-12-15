import base64
import hashlib
import hmac
import json
import os

import pytest
from fastapi.testclient import TestClient

# Juro's secret key is whatever you enter on the webhook; it is used as UTF-8, not decoded.
SECRET = "test_juro_secret_key"
os.environ["JURO_WEBHOOK_SECRET"] = SECRET

from main import app, verify_juro_signature  # noqa: E402

client = TestClient(app)

# Based on Juro's documented example contract event body
SIGNED_PAYLOAD = {
    "event": {
        "type": "contract.signed",
        "by": {"email": "user@juro.com", "name": "Name Surname", "side": "internal"},
    },
    "contract": {
        "id": "5de92ae0bb0bf42c5ce2fe7c",
        "name": "Infinity industries",
        "status": "signed",
        "template": {"id": "5de9227402e24204247757c4", "name": "Infinity template"},
    },
}
BODY = json.dumps(SIGNED_PAYLOAD).encode()


def sign(body: bytes, key: str = SECRET) -> str:
    """Build the header Juro sends: sha256 + space + hex(HMAC-SHA256(secret, rawBody))."""
    return "sha256 " + hmac.new(key.encode(), body, hashlib.sha256).hexdigest()


def send(body: bytes, signature="__auto__", content_type="application/json"):
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = sign(body)
    if signature is not None:
        headers["signature"] = signature
    return client.post("/webhooks/juro", content=body, headers=headers)


class TestVerifyJuroSignature:
    def test_accepts_valid_signature(self):
        assert verify_juro_signature(BODY, sign(BODY), SECRET)

    def test_rejects_wrong_secret(self):
        assert not verify_juro_signature(BODY, sign(BODY, "wrong_secret"), SECRET)

    def test_rejects_tampered_body(self):
        assert not verify_juro_signature(b"{}", sign(BODY), SECRET)

    def test_rejects_missing_values(self):
        assert not verify_juro_signature(BODY, None, SECRET)
        assert not verify_juro_signature(BODY, "", SECRET)
        assert not verify_juro_signature(BODY, sign(BODY), None)
        assert not verify_juro_signature(BODY, sign(BODY), "")

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY)
        hex_part = sig[7:]
        assert not verify_juro_signature(BODY, hex_part, SECRET)
        assert not verify_juro_signature(BODY, "sha256=" + hex_part, SECRET)
        assert not verify_juro_signature(BODY, "sha256  " + hex_part, SECRET)
        assert not verify_juro_signature(BODY, sig[:-1], SECRET)
        assert not verify_juro_signature(BODY, sig + "0", SECRET)
        assert not verify_juro_signature(BODY, sig[:-1] + "g", SECRET)
        assert not verify_juro_signature(BODY, sig + "\n", SECRET)
        assert not verify_juro_signature(BODY, "sha256 " + "é" * 64, SECRET)
        b64 = base64.b64encode(bytes.fromhex(hex_part)).decode()
        assert not verify_juro_signature(BODY, "sha256 " + b64, SECRET)

    def test_expects_lowercase_hex(self):
        assert not verify_juro_signature(BODY, "sha256 " + sign(BODY)[7:].upper(), SECRET)


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "event": { "type": "contract.created" },  "contract": { "id": "5de92ae0bb0bf42c5ce2fe7c", "name": "Société Générale" } }'.encode()
        assert send(raw).status_code == 200

    def test_tampered_body(self):
        tampered = BODY.replace(b"Infinity", b"Infinitx")
        assert send(tampered, signature=sign(BODY)).status_code == 401

    def test_wrong_secret(self):
        assert send(BODY, signature=sign(BODY, "wrong_secret")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="sha256=not-hex").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_secret(self, monkeypatch):
        monkeypatch.delenv("JURO_WEBHOOK_SECRET")
        assert send(BODY).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event_type",
        [
            "contract.created", "contract.signed", "contract.approval_requested",
            "contract.approval_process_finished", "contract.commented", "something.new",
        ],
    )
    def test_acknowledges_event_types(self, event_type):
        body = json.dumps({**SIGNED_PAYLOAD, "event": {"type": event_type}}).encode()
        assert send(body).status_code == 200


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
