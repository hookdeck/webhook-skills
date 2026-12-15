import hashlib
import hmac
import json
import time
from urllib.parse import urlencode

import pytest
from fastapi.testclient import TestClient

from main import app, parse_body, verify_trengo_signature

# Synthetic signing secret (Trengo's own sample uses 'my-secret'); used as UTF-8 text
SECRET = "trengo-test-signing-secret"
FORM = "application/x-www-form-urlencoded"

# Form bodies with the fields listed in Trengo's "Event payload" docs
INBOUND = urlencode({
    "message_id": "901",
    "ticket_id": "4521",
    "contact_id": "77",
    "message": "Hi, where is my order?",
    "contact_name": "Jane Doe",
    "channel_id": "12",
}).encode()
TICKET_CLOSED = urlencode({"ticket_id": "4521"}).encode()


@pytest.fixture(autouse=True)
def secret(monkeypatch):
    monkeypatch.setenv("TRENGO_SIGNING_SECRET", SECRET)


@pytest.fixture
def client():
    return TestClient(app)


def now() -> int:
    return int(time.time())


def sign(body: bytes, timestamp: int | None = None, key: str = SECRET) -> str:
    """Trengo signs "<timestamp>.<raw body>" and sends "<timestamp>;<hex>"."""
    ts = now() if timestamp is None else timestamp
    return f"{ts};" + hmac.new(key.encode(), f"{ts}.".encode() + body, hashlib.sha256).hexdigest()


def send(client, body: bytes, webhook_type="INBOUND", signature="auto", content_type=FORM):
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = sign(body)
    if signature is not None:
        headers["trengo-signature"] = signature
    url = "/webhooks/trengo" + (f"?type={webhook_type}" if webhook_type else "")
    return client.post(url, content=body, headers=headers)


class TestValidEvents:
    def test_inbound_form(self, client, capsys):
        res = send(client, INBOUND)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert "INBOUND message 901 on ticket 4521 (channel 12)" in capsys.readouterr().out

    def test_ticket_closed(self, client, capsys):
        assert send(client, TICKET_CLOSED, webhook_type="TICKET_CLOSED").status_code == 200
        assert "TICKET_CLOSED: ticket 4521" in capsys.readouterr().out

    def test_json_body(self, client, capsys):
        raw = json.dumps({"ticket_id": 4521, "status": "OPEN"}).encode()
        assert send(client, raw, webhook_type="TICKET_REOPENED", content_type="application/json").status_code == 200
        assert "TICKET_REOPENED: ticket 4521 is OPEN" in capsys.readouterr().out

    def test_charset_and_nested_fields(self, client):
        raw = INBOUND + b"&referral%5Bsource_type%5D=ad&referral%5Bctwa_clid%5D=abc"
        assert send(client, raw, content_type=f"{FORM}; charset=UTF-8").status_code == 200
        assert parse_body(raw, FORM)["referral[source_type]"] == "ad"

    def test_type_from_body(self, client, capsys):
        raw = urlencode({"type": "WHATSAPP_MESSAGE_READ", "message_id": "5", "ticket_id": "6"}).encode()
        assert send(client, raw, webhook_type=None).status_code == 200
        assert "WHATSAPP_MESSAGE_READ: message 5 on ticket 6" in capsys.readouterr().out

    def test_unknown_type(self, client, capsys):
        assert send(client, TICKET_CLOSED, webhook_type=None).status_code == 200
        assert "Unhandled Trengo webhook type: (unknown)" in capsys.readouterr().out
        assert send(client, TICKET_CLOSED, webhook_type="lower_case").status_code == 200

    def test_exact_bytes(self, client):
        raw = b"message_id=1&ticket_id=2&message=caf%C3%A9+%E2%98%83&contact_name=Zo%C3%AB"
        assert send(client, raw).status_code == 200


class TestSignatureRejection:
    def test_missing_or_empty(self, client):
        assert send(client, INBOUND, signature=None).status_code == 401
        assert send(client, INBOUND, signature="").status_code == 401

    def test_wrong_secret(self, client):
        assert send(client, INBOUND, signature=sign(INBOUND, key="another-secret")).status_code == 401

    def test_tampered_body(self, client):
        assert send(client, INBOUND.replace(b"4521", b"9999"), signature=sign(INBOUND)).status_code == 401

    def test_tampered_timestamp(self, client):
        ts, hex_digest = sign(INBOUND).split(";")
        assert send(client, INBOUND, signature=f"{int(ts) + 1};{hex_digest}").status_code == 401

    def test_other_signed_content(self, client):
        ts = now()
        body_only = hmac.new(SECRET.encode(), INBOUND, hashlib.sha256).hexdigest()
        semicolon = hmac.new(SECRET.encode(), f"{ts};".encode() + INBOUND, hashlib.sha256).hexdigest()
        assert send(client, INBOUND, signature=f"{ts};{body_only}").status_code == 401
        assert send(client, INBOUND, signature=f"{ts};{semicolon}").status_code == 401

    def test_malformed_headers(self, client):
        ts, hex_digest = sign(INBOUND).split(";")
        malformed = [
            hex_digest,
            ts,
            f"{ts}.{hex_digest}",
            f"{ts},{hex_digest}",
            f"t={ts};{hex_digest}",
            f"{ts};{hex_digest.upper()}",
            f"{ts};{hex_digest[:-1]}",
            f"{ts};{hex_digest}0",
            f"{ts};{hex_digest};{hex_digest}",
        ]
        for signature in malformed:
            assert send(client, INBOUND, signature=signature).status_code == 401


class TestBodyHandling:
    @pytest.mark.parametrize("raw", [b"not json", b"[1,2]", b"null"])
    def test_invalid_json(self, client, raw):
        assert send(client, raw, content_type="application/json").status_code == 400

    def test_unparseable_content_type(self, client):
        assert send(client, INBOUND, content_type="text/plain").status_code == 400

    def test_secret_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("TRENGO_SIGNING_SECRET")
        assert send(client, INBOUND).status_code == 500


class TestVerifyFunction:
    def test_reports_errors(self):
        assert verify_trengo_signature(TICKET_CLOSED, sign(TICKET_CLOSED), SECRET) == (True, None)
        assert verify_trengo_signature(TICKET_CLOSED, None, SECRET) == (False, "Missing Trengo-Signature header")
        assert verify_trengo_signature(TICKET_CLOSED, sign(TICKET_CLOSED) + "\n", SECRET)[1] == "Malformed Trengo-Signature header"
        assert verify_trengo_signature(TICKET_CLOSED, f"1;{'0' * 64}", SECRET)[1] == "Signature mismatch"
