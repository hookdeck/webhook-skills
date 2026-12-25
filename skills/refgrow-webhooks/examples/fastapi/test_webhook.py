import hashlib
import hmac
import json
import logging
import os

import pytest
from fastapi.testclient import TestClient

SECRET = "test_refgrow_secret"
os.environ["REFGROW_WEBHOOK_SECRET"] = SECRET

from main import app  # noqa: E402

client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_env(monkeypatch):
    monkeypatch.setenv("REFGROW_WEBHOOK_SECRET", SECRET)


def sign(body: bytes, secret=SECRET) -> str:
    """Matches Refgrow: 'sha256=' + lowercase hex HMAC-SHA256 of the raw body."""
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


PARTNER = {"id": "456", "email": "partner@example.com"}
CONVERSION = {
    "referrer": PARTNER,
    "referred": {"id": "789", "email": "customer@example.com"},
    "conversion": {"id": "1001", "amount": 99, "commission_amount": 19.8, "base_value": 99, "reference": "in_123"},
}
PAYLOADS = {
    "conversion.created": CONVERSION,
    "conversion.updated": CONVERSION,
    "affiliate.created": {"affiliate": {**PARTNER, "referral_code": "partner20", "status": "active"}},
    "affiliate.updated": {"affiliate": {"id": 456, "user_email": "partner@example.com", "status": "active"}},
    "referral.created": {
        "referral": {"id": "789", "email": "customer@example.com", "affiliate_id": "456", "conversion_status": "pending"}
    },
    "payout.created": {
        "payout": {"id": "12", "amount": 250, "method": "paypal", "conversions_settled": 3},
        "affiliate": PARTNER,
    },
    "test": {"data": {"test": True, "message": "This is a test event from Refgrow"}},
}


def event(name: str) -> bytes:
    return json.dumps({"event": name, "timestamp": 1798200000, "project_id": "123", **PAYLOADS.get(name, {})}).encode()


def post(body: bytes, signature=None):
    headers = {"Content-Type": "application/json"}
    if signature is not None:
        headers["X-Refgrow-Signature"] = signature
    return client.post("/webhooks/refgrow", content=body, headers=headers)


class TestSignatureVerification:
    def test_accepts_valid_signature(self):
        body = event("conversion.created")
        res = post(body, sign(body))
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_verifies_exact_bytes_not_reserialised_body(self):
        body = (json.dumps(json.loads(event("payout.created")), indent=4) + "\n").encode()
        assert post(body, sign(body)).status_code == 200

    def test_rejects_wrong_secret(self):
        body = event("conversion.created")
        assert post(body, sign(body, "another_secret")).status_code == 401

    def test_rejects_tampered_body(self):
        assert post(event("payout.created"), sign(event("conversion.created"))).status_code == 401

    def test_rejects_missing_signature_header(self):
        assert post(event("conversion.created")).status_code == 401

    @pytest.mark.parametrize("signature", [
        "",
        "garbage",
        "ab" * 32,
        "sha256=" + "ab" * 31,
        "sha256=" + "ab" * 33,
        "sha256=" + "zz" * 32,
    ])
    def test_rejects_malformed_signature_without_raising(self, signature):
        assert post(event("conversion.created"), signature).status_code == 401

    def test_returns_500_when_secret_not_configured(self, monkeypatch):
        monkeypatch.delenv("REFGROW_WEBHOOK_SECRET")
        body = event("conversion.created")
        assert post(body, sign(body)).status_code == 500


class TestEventHandling:
    @pytest.mark.parametrize("name", list(PAYLOADS))
    def test_handles_event(self, name, caplog):
        body = event(name)
        with caplog.at_level(logging.INFO, logger="refgrow-webhooks"):
            assert post(body, sign(body)).status_code == 200
        assert "Unhandled" not in caplog.text
        assert "None" not in caplog.text

    def test_acknowledges_unhandled_events(self, caplog):
        body = event("referral_canceled")
        with caplog.at_level(logging.INFO, logger="refgrow-webhooks"):
            assert post(body, sign(body)).status_code == 200
        assert "Unhandled event: referral_canceled" in caplog.text

    def test_rejects_validly_signed_non_json(self):
        body = b"not json"
        assert post(body, sign(body)).status_code == 400
