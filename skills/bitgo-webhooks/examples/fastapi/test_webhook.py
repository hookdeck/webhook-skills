# Generated with: bitgo-webhooks skill
# https://github.com/hookdeck/webhook-skills

import base64
import hashlib
import hmac
import os

import pytest

# Synthetic secret
SECRET = "bitgo_synthetic_webhook_secret_5e2d"
os.environ["BITGO_WEBHOOK_SECRET"] = SECRET

from fastapi.testclient import TestClient  # noqa: E402

from main import app, verify_bitgo_signature  # noqa: E402

client = TestClient(app)

# Bodies from BitGo's Crypto-as-a-Service payload examples (transfer trimmed to its main fields).
BODY = '{"hash":"abbea60e9d0f9a2c480344f454b747e2e64ebcc96e3a819ccf87adddeb808e2b","transfer":"6995f3e4382a02d65d57e6ea60e8513d","coin":"ofctusd","type":"transfer","state":"confirmed","wallet":"6967dbd76e03e014ca3ccec6839a046a","walletType":"trading","transferType":"receive","value":10000,"valueString":"10000"}'
BODY2 = '{"type":"pendingapproval","pendingApprovalType":"transactionRequest","pendingApprovalId":"699727b1281a7931afe20b3549a9d93d","walletId":"6967dbd76e03e014ca3ccec6839a046a","walletLabel":"TestUser+3-ofc-wallet","state":"approved","simulation":false}'
BODY3 = '{"enterpriseId":"6967d9efb19e363649a0a30559ae29ec","organizationId":"695d68b362ce13d38fa6a4fe","walletId":"6994da8007e963313a01c6a77e28f94a","txRequestId":"c8450292-61f8-406d-bdc7-c1ca4bbb8147","txRequestVersion":10,"webhookType":"txRequest","sequenceIds":[],"oldState":"pendingDelivery","newState":"delivered"}'


def sign(body, key=SECRET):
    if isinstance(key, str):
        key = key.encode("utf-8")
    return "" + hmac.new(key, body.encode("utf-8"), hashlib.sha256).hexdigest()


def sign_other_encoding(body, key=SECRET):
    digest = hmac.new(key.encode("utf-8"), body.encode("utf-8"), hashlib.sha256).digest()
    return "" + base64.b64encode(digest).decode()


def post(body, signature=None, headers=None):
    all_headers = {"Content-Type": "application/json", **(headers or {})}
    if signature is not None:
        all_headers["X-Signature-SHA256"] = signature
    return client.post("/webhooks/bitgo", content=body.encode("utf-8"), headers=all_headers)


@pytest.fixture(autouse=True)
def env(monkeypatch):
    monkeypatch.setenv("BITGO_WEBHOOK_SECRET", SECRET)


def test_signature_over_raw_body_is_accepted():
    assert verify_bitgo_signature(BODY, sign(BODY), SECRET)


def test_base64_digest_is_rejected():
    assert not verify_bitgo_signature(BODY, sign_other_encoding(BODY), SECRET)


def test_valid_signature_is_accepted():
    res = post(BODY, sign(BODY))
    assert res.status_code == 200
    assert res.json() == {"received": True, "type": "transfer", "wallet": "6967dbd76e03e014ca3ccec6839a046a"}


def test_second_event_type_is_handled():
    res = post(BODY2, sign(BODY2))
    assert res.status_code == 200
    data = res.json()
    assert data["type"] == "pendingapproval"
    assert data["wallet"] == "6967dbd76e03e014ca3ccec6839a046a"


def test_type_is_read_from_webhook_type():
    res = post(BODY3, sign(BODY3))
    assert res.status_code == 200
    assert res.json()["type"] == "txRequest"


def test_other_secret_is_rejected():
    assert post(BODY, sign(BODY, "wrong_secret")).status_code == 401


def test_tampered_body_is_rejected():
    assert post(BODY.replace('"state":"confirmed"', '"state":"failed"'), sign(BODY)).status_code == 401


def test_missing_signature_header_is_rejected():
    assert post(BODY).status_code == 401


def test_secret_with_trailing_newline_is_accepted(monkeypatch):
    monkeypatch.setenv("BITGO_WEBHOOK_SECRET", SECRET + "\n")
    assert post(BODY, sign(BODY)).status_code == 200


def test_invalid_json_after_valid_signature():
    body = '{"truncated": '
    assert post(body, sign(body)).status_code == 400


def test_fails_closed_without_secret(monkeypatch):
    monkeypatch.delenv("BITGO_WEBHOOK_SECRET")
    assert post(BODY, sign(BODY)).status_code == 500
