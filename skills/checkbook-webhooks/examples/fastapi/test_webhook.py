import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, parse_signature_header, verify_checkbook_signature

# Synthetic webhook key in the same shape as Checkbook's (letters and numbers, used as UTF-8 text)
KEY = "a7c3e91f0b2d4c6e8f1a3b5c7d9e0f2a4"

# Published example from Checkbook's webhook docs
DOCS_KEY = "335b5728e25b582e88995fce207bff380"
DOCS_BODY = b'{ "id": "de7ef9b5ed7945368cd9d5c84c13d86b" }'
DOCS_NONCE = "1243549809"
DOCS_SIGNATURE = "ee23a8e152384caa501647cf550c9b7c3e74162af2811863d1c5f62f67b93bb2"

# Payloads from Checkbook's "Supported Events" docs
PAYMENT = {
    "status": "IN_PROCESS",
    "id": "8b0ececd521c425db52cddf8d6930d54",
    "type": "CHECK",
    "deposit_option": "ACH",
    "event_ts": "2026-08-24T23:21:24.608",
}
INVOICE = {"status": "PAID", "id": "438fd2d78d7b4b579d6d0968633768f3", "type": "INVOICE"}
WALLET = {
    "amount": 500.00,
    "balance": 1852.23,
    "id": "5b7946d45a7a4c7eb457cb7fe05250b3",
    "type": "PREFUND_ACCOUNT",
    "user_id": "bb100683cfa34ed9a17e42de91e1ea28",
    "description": "Dinner party Dundie Award refund",
}


@pytest.fixture(autouse=True)
def webhook_key(monkeypatch):
    monkeypatch.setenv("CHECKBOOK_WEBHOOK_KEY", KEY)


@pytest.fixture
def client():
    return TestClient(app)


def sign(body: bytes, nonce: str, key: str = KEY) -> str:
    """Checkbook signs the raw body followed by the nonce: hex(HMAC-SHA256(key, body + nonce))."""
    return hmac.new(key.encode(), body + nonce.encode(), hashlib.sha256).hexdigest()


def header(body: bytes, nonce: str = "1765811234", key: str = KEY) -> str:
    return f"nonce={nonce},signature={sign(body, nonce, key)}"


def send(client, body, signature="auto", content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = header(raw)
    if signature is not None:
        headers["signature"] = signature
    return client.post("/webhooks/checkbook", content=raw, headers=headers)


class TestPublishedExample:
    def test_reproduces_documented_signature(self):
        hex_digest = sign(DOCS_BODY, DOCS_NONCE, DOCS_KEY)
        assert hex_digest.startswith("ee23a8e1")
        assert hex_digest.endswith("bb2")
        assert hex_digest == DOCS_SIGNATURE

    def test_verifies_documented_request(self):
        docs_header = f"nonce={DOCS_NONCE},signature={DOCS_SIGNATURE}"
        assert verify_checkbook_signature(DOCS_BODY, docs_header, DOCS_KEY) is True
        assert verify_checkbook_signature(DOCS_BODY, docs_header, KEY) is False

    def test_documented_request_end_to_end(self, client, monkeypatch, capsys):
        monkeypatch.setenv("CHECKBOOK_WEBHOOK_KEY", DOCS_KEY)
        res = send(client, DOCS_BODY, signature=f"nonce={DOCS_NONCE},signature={DOCS_SIGNATURE}")
        assert res.status_code == 200
        assert "Unhandled Checkbook webhook type: (none)" in capsys.readouterr().out


class TestValidEvents:
    def test_payment_status_update(self, client, capsys):
        res = send(client, PAYMENT)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert "Payment 8b0ececd521c425db52cddf8d6930d54 is IN_PROCESS via ACH" in capsys.readouterr().out

    def test_invoice_and_wallet(self, client, capsys):
        assert send(client, INVOICE).status_code == 200
        assert send(client, WALLET).status_code == 200
        out = capsys.readouterr().out
        assert "Invoice 438fd2d78d7b4b579d6d0968633768f3 is PAID" in out
        assert "Wallet 5b7946d45a7a4c7eb457cb7fe05250b3 received 500.0 (balance 1852.23)" in out

    @pytest.mark.parametrize("separator", [",", ", ", ",  ", ",\t"])
    def test_optional_whitespace_after_comma(self, client, separator):
        raw = json.dumps(PAYMENT).encode()
        signature = f"nonce=42{separator}signature={sign(raw, '42')}"
        assert send(client, raw, signature=signature).status_code == 200

    def test_verifies_exact_bytes_received(self, client):
        raw = '{\n  "id": "abc",\n  "type":   "USER", "status": "VERIFIED", "note": "café ☃"\n}'.encode()
        assert send(client, raw).status_code == 200

    def test_accepts_any_content_type(self, client):
        assert send(client, INVOICE, content_type="text/plain").status_code == 200


class TestSignatureRejection:
    def test_missing_or_empty_header(self, client):
        assert send(client, PAYMENT, signature=None).status_code == 401
        assert send(client, PAYMENT, signature="").status_code == 401

    def test_wrong_key(self, client):
        raw = json.dumps(PAYMENT).encode()
        assert send(client, raw, signature=header(raw, "7", "another-key")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(PAYMENT).encode()
        tampered = raw.replace(b"IN_PROCESS", b"PAID")
        assert send(client, tampered, signature=header(raw, "7")).status_code == 401

    def test_different_nonce(self, client):
        raw = json.dumps(PAYMENT).encode()
        assert send(client, raw, signature=f"nonce=8,signature={sign(raw, '7')}").status_code == 401

    def test_body_only_signature(self, client):
        raw = json.dumps(PAYMENT).encode()
        body_only = hmac.new(KEY.encode(), raw, hashlib.sha256).hexdigest()
        assert send(client, raw, signature=f"nonce=7,signature={body_only}").status_code == 401

    def test_malformed_headers(self, client):
        raw = json.dumps(PAYMENT).encode()
        hex_digest = sign(raw, "7")
        malformed = [
            hex_digest,
            f"signature={hex_digest}",
            f"signature={hex_digest},nonce=7",
            f"nonce=7;signature={hex_digest}",
            f"nonce=,signature={hex_digest}",
            f"nonce=7,signature={hex_digest.upper()}",
            f"nonce=7,signature={hex_digest[:-1]}",
            f"nonce=7,signature={hex_digest}0",
            f"nonce=7,signature=sha256={hex_digest}",
        ]
        for signature in malformed:
            assert send(client, raw, signature=signature).status_code == 401


class TestBodyHandling:
    def test_invalid_json(self, client):
        assert send(client, b"not json").status_code == 400

    @pytest.mark.parametrize("raw", [b"null", b"[1,2]", b"42", b'"text"'])
    def test_body_must_be_an_object(self, client, raw):
        assert send(client, raw).status_code == 400

    def test_wrong_typed_fields_are_ignored(self, client):
        weird = {"id": {"nested": True}, "status": ["PAID"], "type": "PREFUND_ACCOUNT", "amount": "5"}
        assert send(client, weird).status_code == 200

    def test_key_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("CHECKBOOK_WEBHOOK_KEY")
        assert send(client, PAYMENT).status_code == 500


class TestParseHeader:
    def test_parse(self):
        hex_digest = "a" * 64
        assert parse_signature_header(f"nonce=123,signature={hex_digest}") == ("123", hex_digest)
        assert parse_signature_header(f"nonce=123,signature={hex_digest}\n") is None
        assert parse_signature_header(f"nonce=é,signature={hex_digest}") is None
        assert parse_signature_header(None) is None
