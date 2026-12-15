import base64
import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, verify_anchor_signature

# Synthetic token (Anchor lets you choose it when creating the webhook)
TOKEN = "test_anchor_token_5f2c9e"

# Known answer from the JavaScript sample in Anchor's "Securing your Webhooks" docs
DOCS_TOKEN = "1234"
DOCS_BODY = b'{"hello": "world"}'
DOCS_SIGNATURE = "NDlhNDE3NGQ1ODI2ZTUzNWU2NDg1NDVhNWJiNTU3NDU4OGJhZWVjZA=="

# Event shape from Anchor's Webhooks overview
PAYIN_RECEIVED = {
    "data": {
        "id": "17314910010651037850-anc_py_et",
        "type": "payin.received",
        "attributes": {"createdAt": "2024-11-13T09:43:21.065172119"},
        "relationships": {"payIn": {"data": {"id": "17314909327443804742-anc_py", "type": "PayIn"}}},
    }
}
ACCOUNT_OPENED = {
    "data": {
        "id": "1696926867868-anc_et",
        "type": "account.opened",
        "relationships": {"account": {"data": {"id": "0004702294260-anc_acc", "type": "DepositAccount"}}},
    },
    "included": [{"id": "0004702294260-anc_acc", "type": "DepositAccount", "attributes": {"status": "ACTIVE"}}],
}


@pytest.fixture(autouse=True)
def token(monkeypatch):
    monkeypatch.setenv("ANCHOR_WEBHOOK_SECRET", TOKEN)


@pytest.fixture
def client():
    return TestClient(app)


def sign(body: bytes, key: str = TOKEN) -> str:
    """Anchor's scheme: base64 of the lowercase hex HMAC-SHA1 digest text."""
    return base64.b64encode(hmac.new(key.encode(), body, hashlib.sha1).hexdigest().encode()).decode()


def send(client, body, signature="auto", content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = sign(raw)
    if signature is not None:
        headers["x-anchor-signature"] = signature
    return client.post("/webhooks/anchor", content=raw, headers=headers)


class TestDocsKnownAnswer:
    def test_signature_value(self):
        assert sign(DOCS_BODY, DOCS_TOKEN) == DOCS_SIGNATURE
        assert verify_anchor_signature(DOCS_BODY, DOCS_SIGNATURE, DOCS_TOKEN) is True

    def test_through_the_endpoint(self, client, monkeypatch):
        monkeypatch.setenv("ANCHOR_WEBHOOK_SECRET", DOCS_TOKEN)
        res = send(client, DOCS_BODY, signature=DOCS_SIGNATURE)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_body_without_the_space_fails(self, client, monkeypatch):
        monkeypatch.setenv("ANCHOR_WEBHOOK_SECRET", DOCS_TOKEN)
        assert send(client, b'{"hello":"world"}', signature=DOCS_SIGNATURE).status_code == 401


class TestValidEvents:
    def test_payin_received(self, client, capsys):
        assert send(client, PAYIN_RECEIVED).status_code == 200
        out = capsys.readouterr().out
        assert "Anchor event 17314910010651037850-anc_py_et" in out
        assert "payin.received: incoming money (payIn=PayIn:17314909327443804742-anc_py)" in out

    def test_account_opened_with_included(self, client, capsys):
        assert send(client, ACCOUNT_OPENED).status_code == 200
        assert "account.opened: account event (account=DepositAccount:0004702294260-anc_acc)" in capsys.readouterr().out

    def test_unhandled_event(self, client, capsys):
        assert send(client, {"data": {"id": "evt_1", "type": "statement.completed"}}).status_code == 200
        assert "Unhandled Anchor event: statement.completed" in capsys.readouterr().out

    @pytest.mark.parametrize("content_type", ["application/json", "text/plain"])
    def test_exact_bytes_any_content_type(self, client, content_type):
        raw = '{\n  "data": {"id": "evt_1",  "type": "customer.created", "note": "café ☃"}\n}'.encode()
        assert send(client, raw, content_type=content_type).status_code == 200


class TestSignatureRejection:
    @pytest.mark.parametrize("signature", [None, ""])
    def test_missing_or_empty(self, client, signature):
        assert send(client, PAYIN_RECEIVED, signature=signature).status_code == 401

    def test_wrong_token(self, client):
        raw = json.dumps(PAYIN_RECEIVED).encode()
        assert send(client, raw, signature=sign(raw, "another-token")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(PAYIN_RECEIVED).encode()
        tampered = raw.replace(b"payin.received", b"payment.settled")
        assert send(client, tampered, signature=sign(raw)).status_code == 401

    def test_other_encodings(self, client):
        raw = json.dumps(PAYIN_RECEIVED).encode()
        digest = hmac.new(TOKEN.encode(), raw, hashlib.sha1)
        malformed = [
            base64.b64encode(digest.digest()).decode(),  # base64 of the raw digest bytes
            digest.hexdigest(),  # bare hex
            base64.b64encode(digest.hexdigest().upper().encode()).decode(),  # UPPERCASE hex
            base64.b64encode(hmac.new(TOKEN.encode(), raw, hashlib.sha256).hexdigest().encode()).decode(),
            sign(raw)[:-2],
            sign(raw) + "x",
            "sha1=" + sign(raw),
        ]
        for signature in malformed:
            assert send(client, raw, signature=signature).status_code == 401


class TestBodyHandling:
    @pytest.mark.parametrize("raw", [b"not json", b"null", b"[1,2]", b"42", b'"text"'])
    def test_invalid_or_non_object_json(self, client, raw):
        assert send(client, raw).status_code == 400

    def test_wrong_typed_fields_are_ignored(self, client):
        weird = {"data": {"id": 7, "type": ["x"], "relationships": {"a": "b", "c": {"data": "d"}}}}
        assert send(client, weird).status_code == 200
        assert send(client, {"data": "x"}).status_code == 200

    def test_token_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("ANCHOR_WEBHOOK_SECRET")
        assert send(client, PAYIN_RECEIVED).status_code == 500


class TestVerifyFunction:
    def test_rejects_bad_inputs_without_raising(self):
        assert verify_anchor_signature(DOCS_BODY, None, DOCS_TOKEN) is False
        assert verify_anchor_signature(DOCS_BODY, DOCS_SIGNATURE + "\n", DOCS_TOKEN) is False
        assert verify_anchor_signature(DOCS_BODY, "é" * 56, DOCS_TOKEN) is False
