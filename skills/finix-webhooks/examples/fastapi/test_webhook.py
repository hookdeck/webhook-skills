import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient

from main import app, parse_finix_signature, verify_finix_signature

# Finix signing keys are 64 hex characters, used as UTF-8 text (never hex-decoded). Synthetic value.
KEY = "5e2b8c4f1a7d3e9b6c0f2a8d4e1b7c3f9a6d2e8b5c1f7a3d9e6b2c8f4a1d7e3b"

# Based on the transfer event in Finix's "Integrating into Webhooks" FAQ
TRANSFER_CREATED = {
    "id": "event_7eAz5GUWUGa9sGcToi1Xk4",
    "type": "created",
    "entity": "transfer",
    "occurred_at": "2023-01-05T21:58:48.022174",
    "_embedded": {
        "transfers": [
            {"id": "TR3CpnVVxM1iapJgxdyb5Hsz", "type": "DEBIT", "state": "SUCCEEDED", "amount": 662154, "currency": "USD"}
        ]
    },
}
DISPUTE_CREATED = {
    "id": "event_dispute1",
    "type": "created",
    "entity": "dispute",
    "_embedded": {"disputes": [{"id": "DIs7yQRkHDdMYhurzYz72SFk", "state": "PENDING"}]},
}


@pytest.fixture(autouse=True)
def signing_key(monkeypatch):
    monkeypatch.setenv("FINIX_WEBHOOK_SECRET", KEY)
    monkeypatch.delenv("FINIX_WEBHOOK_TOLERANCE_SECONDS", raising=False)


@pytest.fixture
def client():
    return TestClient(app)


def now() -> int:
    return int(time.time())


def hmac_hex(body: bytes, timestamp: int, key: bytes | str = KEY) -> str:
    key_bytes = key.encode() if isinstance(key, str) else key
    return hmac.new(key_bytes, f"{timestamp}:".encode() + body, hashlib.sha256).hexdigest()


def sign(body: bytes, timestamp: int | None = None, key: bytes | str = KEY) -> str:
    """Finix signs "<timestamp>:<raw body>" and sends "timestamp=<ts>, sig=<hex>"."""
    ts = now() if timestamp is None else timestamp
    return f"timestamp={ts}, sig={hmac_hex(body, ts, key)}"


def send(client, body, signature="auto", content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = sign(raw)
    if signature is not None:
        headers["finix-signature"] = signature
    return client.post("/webhooks/finix", content=raw, headers=headers)


class TestValidEvents:
    def test_transfer_created(self, client, capsys):
        res = send(client, TRANSFER_CREATED)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert "transfer.created: transfer TR3CpnVVxM1iapJgxdyb5Hsz for 662154 USD is SUCCEEDED" in capsys.readouterr().out

    def test_dispute_created(self, client, capsys):
        assert send(client, DISPUTE_CREATED).status_code == 200
        assert "dispute.created: dispute DIs7yQRkHDdMYhurzYz72SFk is PENDING" in capsys.readouterr().out

    def test_unhandled_event(self, client, capsys):
        event = {"id": "event_x", "entity": "settlement", "type": "accruing_started", "_embedded": {}}
        assert send(client, event).status_code == 200
        assert "Unhandled Finix event: settlement.accruing_started" in capsys.readouterr().out

    def test_exact_bytes_and_any_content_type(self, client):
        raw = b'{\n  "id" : "event_1",\n  "type" : "created",\n  "entity" : "application_profile",\n  "_embedded" : { }\n}'
        assert send(client, raw).status_code == 200
        assert send(client, raw, content_type="text/plain").status_code == 200

    def test_header_variants(self, client):
        raw = json.dumps(TRANSFER_CREATED).encode()
        ts = now()
        hex_digest = hmac_hex(raw, ts)
        assert send(client, raw, signature=f"timestamp={ts},sig={hex_digest}").status_code == 200
        assert send(client, raw, signature=f"timestamp={ts},  sig={hex_digest}").status_code == 200
        assert send(client, raw, signature=f"timestamp={ts}, sig={hex_digest.upper()}").status_code == 200

    def test_any_matching_signature(self, client):
        raw = json.dumps(TRANSFER_CREATED).encode()
        ts = now()
        other = hmac_hex(raw, ts, "previous-signing-key")
        header = f"timestamp={ts}, sig={other}, sig={hmac_hex(raw, ts)}"
        assert send(client, raw, signature=header).status_code == 200


class TestSignatureRejection:
    def test_missing_or_empty(self, client):
        assert send(client, TRANSFER_CREATED, signature=None).status_code == 401
        assert send(client, TRANSFER_CREATED, signature="").status_code == 401

    def test_wrong_key_and_hex_decoded_key(self, client):
        raw = json.dumps(TRANSFER_CREATED).encode()
        ts = now()
        assert send(client, raw, signature=sign(raw, ts, "another-key")).status_code == 401
        assert send(client, raw, signature=f"timestamp={ts}, sig={hmac_hex(raw, ts, bytes.fromhex(KEY))}").status_code == 401

    def test_tampered_body_and_timestamp(self, client):
        raw = json.dumps(TRANSFER_CREATED).encode()
        ts = now()
        assert send(client, raw.replace(b"SUCCEEDED", b"FAILED"), signature=sign(raw, ts)).status_code == 401
        assert send(client, raw, signature=f"timestamp={ts - 1}, sig={hmac_hex(raw, ts)}").status_code == 401

    def test_other_signed_content(self, client):
        raw = json.dumps(TRANSFER_CREATED).encode()
        ts = now()
        dot = hmac.new(KEY.encode(), f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()
        body_only = hmac.new(KEY.encode(), raw, hashlib.sha256).hexdigest()
        assert send(client, raw, signature=f"timestamp={ts}, sig={dot}").status_code == 401
        assert send(client, raw, signature=f"timestamp={ts}, sig={body_only}").status_code == 401

    def test_malformed_headers(self, client):
        raw = json.dumps(TRANSFER_CREATED).encode()
        ts = now()
        hex_digest = hmac_hex(raw, ts)
        malformed = [
            hex_digest,
            f"sig={hex_digest}",
            f"timestamp={ts}",
            f"timestamp={ts}; sig={hex_digest}",
            f"timestamp=t{ts}, sig={hex_digest}",
            f"timestamp={ts}, timestamp={ts}, sig={hex_digest}",
            f"timestamp={ts}, sig={hex_digest}, v1={hex_digest}",
            f"timestamp={ts}, sig={hex_digest[:-1]}",
            f"timestamp={ts}, sig={hex_digest}0",
            f"timestamp={ts}, sig=sha256={hex_digest}",
            f"timestamp={ts}, sig=",
        ]
        for signature in malformed:
            assert send(client, raw, signature=signature).status_code == 401

    def test_no_window_by_default(self, client):
        raw = json.dumps(TRANSFER_CREATED).encode()
        assert send(client, raw, signature=sign(raw, now() - 86400)).status_code == 200
        assert send(client, raw, signature=sign(raw, 1700000000)).status_code == 200

    def test_zero_tolerance_means_no_window(self, client, monkeypatch):
        monkeypatch.setenv("FINIX_WEBHOOK_TOLERANCE_SECONDS", "0")
        raw = json.dumps(TRANSFER_CREATED).encode()
        assert send(client, raw, signature=sign(raw, now() - 86400)).status_code == 200

    @pytest.mark.parametrize("offset", [-301, 301])
    def test_timestamp_outside_configured_window(self, client, monkeypatch, offset):
        monkeypatch.setenv("FINIX_WEBHOOK_TOLERANCE_SECONDS", "300")
        raw = json.dumps(TRANSFER_CREATED).encode()
        assert send(client, raw, signature=sign(raw, now() + offset)).status_code == 401

    def test_timestamp_within_configured_window(self, client, monkeypatch):
        monkeypatch.setenv("FINIX_WEBHOOK_TOLERANCE_SECONDS", "300")
        raw = json.dumps(TRANSFER_CREATED).encode()
        assert send(client, raw, signature=sign(raw, now() - 240)).status_code == 200


class TestValidationRequest:
    def test_empty_unsigned_body_is_acknowledged(self, client, capsys):
        assert send(client, b"", signature=None).status_code == 200
        assert "Finix webhook validation request acknowledged" in capsys.readouterr().out

    def test_empty_signed_body_is_verified(self, client):
        assert send(client, b"", signature=sign(b"")).status_code == 200
        assert send(client, b"", signature=sign(b"", key="another-key")).status_code == 401


class TestBodyHandling:
    @pytest.mark.parametrize(
        "raw", [b"not json", b"null", b"[1,2]", b'{"type":"created"}', b'{"entity":"transfer"}', b'{"entity":1,"type":"x"}']
    )
    def test_invalid_body(self, client, raw):
        assert send(client, raw).status_code == 400

    def test_wrong_typed_fields_are_ignored(self, client):
        weird = {"entity": "transfer", "type": "created", "_embedded": {"transfers": ["x", 1]}}
        assert send(client, weird).status_code == 200
        assert send(client, {**weird, "_embedded": "x"}).status_code == 200

    def test_signing_key_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("FINIX_WEBHOOK_SECRET")
        assert send(client, TRANSFER_CREATED).status_code == 500


class TestVerifyFunction:
    # Key and timestamp from Finix's documented example. The signature printed in the docs does not
    # reproduce from the documented inputs, so this test signs with the documented algorithm instead.
    DOCS_KEY = "a1fc2b789d958e8a9a3517c9c8b129d5c2cecedfc68788345aaf9a5b2a859976"
    DOCS_TIMESTAMP = 1764948460
    DOCS_BODY = b'{\n  "id" : "event_7eAz5GUWUGa9sGcToi1Xk3",\n  "type" : "created",\n  "entity" : "application_profile"\n}'

    def test_documented_algorithm(self):
        header = sign(self.DOCS_BODY, self.DOCS_TIMESTAMP, self.DOCS_KEY)
        assert verify_finix_signature(self.DOCS_BODY, header, self.DOCS_KEY, 300, now=self.DOCS_TIMESTAMP) == (True, None)
        assert verify_finix_signature(self.DOCS_BODY, header, self.DOCS_KEY, 300, now=self.DOCS_TIMESTAMP + 300)[0] is True
        assert verify_finix_signature(self.DOCS_BODY, header, self.DOCS_KEY, 300, now=self.DOCS_TIMESTAMP + 301) == (
            False,
            "Timestamp outside the tolerance window",
        )
        # No tolerance (the default): the timestamp is not checked once a signature matches
        assert verify_finix_signature(self.DOCS_BODY, header, self.DOCS_KEY) == (True, None)

    def test_parse(self):
        assert parse_finix_signature(f"timestamp=1, sig={'A' * 64}") == ("1", ["a" * 64])
        assert parse_finix_signature(f"timestamp=١, sig={'a' * 64}") is None
        assert parse_finix_signature(None) is None
