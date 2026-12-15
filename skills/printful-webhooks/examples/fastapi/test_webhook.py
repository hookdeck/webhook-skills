import base64
import hashlib
import hmac
import json
import os

import pytest
from fastapi.testclient import TestClient

# Printful's secret_key is a hex string; the HMAC key is its decoded bytes.
# This one is '0123456789abcdef' x 8 = 128 hex characters (64 bytes).
SECRET = "0123456789abcdef" * 8
os.environ["PRINTFUL_WEBHOOK_SECRET"] = SECRET

from main import app, is_hex_secret, verify_printful_signature  # noqa: E402

client = TestClient(app)

# Known-answer vector: openssl dgst -sha256 -mac HMAC -macopt hexkey:$SECRET
VECTOR_BODY = (
    b'{"type":"order_created","occurred_at":"2023-04-04T12:36:42Z","retries":0,'
    b'"store_id":123456,"data":{"order":{"id":11111,"external_id":null,"status":"pending",'
    b'"store_id":123456,"dashboard_url":"https://www.printful.com/dashboard?order_id=11111",'
    b'"created_at":"2023-04-04T12:36:41Z","updated_at":"2023-04-04T12:36:42Z"}}}'
)
VECTOR_SIGNATURE = "7a828f2ccb599dba79145f849037bf65b0c3061e4356e30beca8048093669355"
# What you get by (wrongly) keying with the hex text itself
HEX_TEXT_KEY_SIGNATURE = "e9900a3fd68cf4d9b3f5c03781f5832fed604ef291806d21aadb43f90be0a708"
OTHER_SECRET = "ab" * 64


def sign(body: bytes, secret_hex: str = SECRET) -> str:
    """hex(HMAC-SHA256(hex-decoded secret, raw body))."""
    return hmac.new(bytes.fromhex(secret_hex), body, hashlib.sha256).hexdigest()


def send(body: bytes, signature="__auto__", content_type="application/json"):
    headers = {
        "Content-Type": content_type,
        "x-pf-webhook-public-key": "c29tZVB1YmxpY0tleQ==",
    }
    if signature == "__auto__":
        signature = sign(body)
    if signature is not None:
        headers["x-pf-webhook-signature"] = signature
    return client.post("/webhooks/printful", content=body, headers=headers)


class TestVerifyPrintfulSignature:
    def test_known_answer_vector(self):
        assert sign(VECTOR_BODY) == VECTOR_SIGNATURE
        assert verify_printful_signature(VECTOR_BODY, VECTOR_SIGNATURE, SECRET)

    def test_rejects_hex_text_as_key(self):
        assert not verify_printful_signature(VECTOR_BODY, HEX_TEXT_KEY_SIGNATURE, SECRET)

    def test_accepts_uppercase_hex(self):
        assert verify_printful_signature(VECTOR_BODY, VECTOR_SIGNATURE.upper(), SECRET)

    def test_rejects_other_secret_or_tampered_body(self):
        assert not verify_printful_signature(VECTOR_BODY, sign(VECTOR_BODY, OTHER_SECRET), SECRET)
        assert not verify_printful_signature(VECTOR_BODY + b" ", VECTOR_SIGNATURE, SECRET)

    def test_rejects_missing_values(self):
        assert not verify_printful_signature(VECTOR_BODY, None, SECRET)
        assert not verify_printful_signature(VECTOR_BODY, "", SECRET)
        assert not verify_printful_signature(VECTOR_BODY, VECTOR_SIGNATURE, None)
        assert not verify_printful_signature(VECTOR_BODY, VECTOR_SIGNATURE, "")

    def test_rejects_malformed_signatures(self):
        sig = VECTOR_SIGNATURE
        assert not verify_printful_signature(VECTOR_BODY, sig[:-1], SECRET)
        assert not verify_printful_signature(VECTOR_BODY, sig + "0", SECRET)
        assert not verify_printful_signature(VECTOR_BODY, sig[:63] + "g", SECRET)
        assert not verify_printful_signature(VECTOR_BODY, "sha256=" + sig, SECRET)
        assert not verify_printful_signature(VECTOR_BODY, sig + "\n", SECRET)
        assert not verify_printful_signature(VECTOR_BODY, " " + sig, SECRET)
        b64 = base64.b64encode(bytes.fromhex(sig)).decode()
        assert not verify_printful_signature(VECTOR_BODY, b64, SECRET)
        assert not verify_printful_signature(VECTOR_BODY, "é" * 64, SECRET)

    def test_rejects_non_hex_secret(self):
        assert not verify_printful_signature(VECTOR_BODY, VECTOR_SIGNATURE, SECRET[:-1])
        assert not verify_printful_signature(VECTOR_BODY, VECTOR_SIGNATURE, SECRET[:64] + "zz")

    def test_is_hex_secret(self):
        assert is_hex_secret(SECRET)
        assert is_hex_secret("ABCDEF01")
        assert not is_hex_secret("abc")
        assert not is_hex_secret("xyz0")
        assert not is_hex_secret("")
        assert not is_hex_secret(None)


class TestWebhookEndpoint:
    def test_known_answer_vector(self):
        res = send(VECTOR_BODY, signature=VECTOR_SIGNATURE)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_any_content_type(self):
        assert send(VECTOR_BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "type": "order_updated",  "store_id": 1, "retries": 2, "data": { "order": { "id": 1, "external_id": "héllo" } } }'.encode()
        assert send(raw).status_code == 200

    def test_tampered_body(self):
        tampered = VECTOR_BODY.replace(b"11111", b"22222")
        assert send(tampered, signature=VECTOR_SIGNATURE).status_code == 401

    def test_wrong_secret(self):
        assert send(VECTOR_BODY, signature=sign(VECTOR_BODY, OTHER_SECRET)).status_code == 401

    def test_hex_text_as_key(self):
        assert send(VECTOR_BODY, signature=HEX_TEXT_KEY_SIGNATURE).status_code == 401

    def test_malformed_signature(self):
        assert send(VECTOR_BODY, signature="not-hex").status_code == 401

    def test_missing_signature(self):
        assert send(VECTOR_BODY, signature=None).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event_type",
        [
            "order_created", "order_updated", "order_failed", "order_canceled",
            "shipment_sent", "shipment_delivered", "something_new",
        ],
    )
    def test_acknowledges_event_types(self, event_type):
        body = json.dumps({
            "type": event_type, "occurred_at": "2023-04-05T06:07:08Z", "retries": 0, "store_id": 12,
            "data": {"reason": "test", "order": {"id": 1, "status": "pending"},
                     "shipment": {"id": 2, "tracking_number": "X"}},
        }).encode()
        assert send(body).status_code == 200

    def test_catalog_stock_updated_array_data(self):
        body = json.dumps({
            "type": "catalog_stock_updated", "occurred_at": "2023-04-05T06:07:08Z", "retries": 0, "store_id": 12,
            "data": [{"catalog_product_id": 71, "catalog_variant_id": 4011,
                      "techniques": ["dtg"], "availability": "out of stock"}],
        }).encode()
        assert send(body).status_code == 200


class TestMisconfiguredSecret:
    def test_unset_secret(self, monkeypatch):
        monkeypatch.delenv("PRINTFUL_WEBHOOK_SECRET")
        assert send(VECTOR_BODY, signature=VECTOR_SIGNATURE).status_code == 500

    def test_non_hex_secret(self, monkeypatch):
        monkeypatch.setenv("PRINTFUL_WEBHOOK_SECRET", "not-a-hex-secret")
        assert send(VECTOR_BODY, signature=VECTOR_SIGNATURE).status_code == 500
