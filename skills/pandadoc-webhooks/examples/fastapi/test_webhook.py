import base64
import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, verify_pandadoc_signature

# Synthetic shared key
KEY = "test_pandadoc_shared_key"

# Known answer computed with PandaDoc's documented algorithm (hex HMAC-SHA256 of the raw body)
# for the document_creation_failed payload from PandaDoc's webhook reference
KNOWN_BODY = (
    b'[{"event":"document_creation_failed","data":{"id":"ptSNky6J4Q8yDh3QKwa7fZ","error":'
    b'{"type":"validation_error","detail":"Role for form field with name=\'userName\' is not provided in payload"}}}]'
)
KNOWN_SIGNATURE = "5272a4de8d56277db55f423f9dfe123aedfaa510e524f72e5bdb0a9f8672fd8b"

STATE_CHANGED = [
    {"event": "document_state_changed", "data": {"id": "eHCjisfzWydzJnbqnBbvAj", "status": "document.completed"}}
]
TWO_EVENTS = [
    {"event": "recipient_completed", "data": {"id": "doc_1", "action_by": {"email": "john.doe@example.com"}}},
    {"event": "document_completed_pdf_ready", "data": {"id": "doc_1"}},
]


@pytest.fixture(autouse=True)
def shared_key(monkeypatch):
    monkeypatch.setenv("PANDADOC_WEBHOOK_KEY", KEY)


@pytest.fixture
def client():
    return TestClient(app)


def sign(body: bytes, key: str = KEY) -> str:
    return hmac.new(key.encode(), body, hashlib.sha256).hexdigest()


def send(client, body, query=None, content_type="application/json", headers=None):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    qs = f"?signature={sign(raw)}" if query is None else query
    all_headers = {"content-type": content_type, **(headers or {})}
    return client.post(f"/webhooks/pandadoc{qs}", content=raw, headers=all_headers)


class TestValid:
    def test_known_answer(self, client, capsys):
        assert sign(KNOWN_BODY) == KNOWN_SIGNATURE
        assert verify_pandadoc_signature(KNOWN_BODY, [KNOWN_SIGNATURE], KEY) is True
        res = send(client, KNOWN_BODY, query=f"?signature={KNOWN_SIGNATURE}")
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert "document_creation_failed: document ptSNky6J4Q8yDh3QKwa7fZ failed: Role for form field" in capsys.readouterr().out

    def test_every_event_in_the_array(self, client, capsys):
        res = send(client, TWO_EVENTS, headers={"X-PandaDoc-Webhook-Event-Id": "evt-uuid-1"})
        assert res.status_code == 200
        out = capsys.readouterr().out
        assert "PandaDoc delivery evt-uuid-1: 2 event(s)" in out
        assert "recipient_completed: john.doe@example.com completed document doc_1" in out
        assert "document_completed_pdf_ready: PDF ready for document doc_1" in out

    def test_state_changed(self, client, capsys):
        assert send(client, STATE_CHANGED).status_code == 200
        assert "document_state_changed: document eHCjisfzWydzJnbqnBbvAj is now document.completed" in capsys.readouterr().out

    def test_other_query_parameters_and_uppercase_hex(self, client):
        raw = json.dumps(STATE_CHANGED).encode()
        assert send(client, raw, query=f"?workspace_id=abc&signature={sign(raw)}").status_code == 200
        assert send(client, raw, query=f"?signature={sign(raw)}&workspace_id=abc").status_code == 200
        assert send(client, raw, query=f"?signature={sign(raw).upper()}").status_code == 200

    @pytest.mark.parametrize("content_type", ["application/json", "text/plain"])
    def test_exact_bytes_any_content_type(self, client, content_type):
        raw = '[\n  {"event": "document_updated",   "data": {"id": "d1", "name": "café ☃"}}\n]'.encode()
        assert send(client, raw, content_type=content_type).status_code == 200

    def test_unhandled_event_and_empty_array(self, client, capsys):
        assert send(client, [{"event": "template_created", "data": {"id": "t1"}}]).status_code == 200
        assert "Unhandled PandaDoc event: template_created" in capsys.readouterr().out
        assert send(client, b"[]").status_code == 200


class TestSignatureRejection:
    @pytest.mark.parametrize("query", ["", "?", "?signature=", "?signature", "?workspace_id=abc"])
    def test_missing_or_empty(self, client, query):
        assert send(client, STATE_CHANGED, query=query).status_code == 401

    def test_repeated_parameter(self, client):
        raw = json.dumps(STATE_CHANGED).encode()
        good = sign(raw)
        assert send(client, raw, query=f"?signature={good}&signature={good}").status_code == 401
        assert send(client, raw, query=f"?signature={good}&signature={'0' * 64}").status_code == 401

    def test_other_names_and_headers_are_ignored(self, client):
        raw = json.dumps(STATE_CHANGED).encode()
        assert send(client, raw, query=f"?Signature={sign(raw)}").status_code == 401
        assert send(client, raw, query="", headers={"signature": sign(raw)}).status_code == 401

    def test_wrong_key_and_tampered_body(self, client):
        raw = json.dumps(STATE_CHANGED).encode()
        assert send(client, raw, query=f"?signature={sign(raw, 'another-key')}").status_code == 401
        tampered = raw.replace(b"completed", b"declined")
        assert send(client, tampered, query=f"?signature={sign(raw)}").status_code == 401

    def test_malformed_values(self, client):
        raw = json.dumps(STATE_CHANGED).encode()
        good = sign(raw)
        b64 = base64.urlsafe_b64encode(hmac.new(KEY.encode(), raw, hashlib.sha256).digest()).decode()
        for value in [good[:-1], good + "0", f"sha256={good}", b64, good[:-1] + "g", good + "%20", good + "%0A"]:
            assert send(client, raw, query=f"?signature={value}").status_code == 401


class TestBodyHandling:
    @pytest.mark.parametrize("raw", [b"not json", b"null", b'{"event":"document_updated"}', b"42", b'"text"'])
    def test_invalid_or_non_array_json(self, client, raw):
        assert send(client, raw).status_code == 400

    def test_wrong_typed_items_are_skipped(self, client):
        weird = [None, 5, "x", [], {"event": 7, "data": "y"}, {"event": "recipient_completed", "data": {"action_by": "z"}}]
        assert send(client, weird).status_code == 200

    def test_key_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("PANDADOC_WEBHOOK_KEY")
        assert send(client, STATE_CHANGED).status_code == 500


class TestVerifyFunction:
    def test_rejects_bad_inputs_without_raising(self):
        assert verify_pandadoc_signature(KNOWN_BODY, [], KEY) is False
        assert verify_pandadoc_signature(KNOWN_BODY, [KNOWN_SIGNATURE, KNOWN_SIGNATURE], KEY) is False
        assert verify_pandadoc_signature(KNOWN_BODY, [KNOWN_SIGNATURE + "\n"], KEY) is False
        assert verify_pandadoc_signature(KNOWN_BODY, ["é" * 64], KEY) is False
