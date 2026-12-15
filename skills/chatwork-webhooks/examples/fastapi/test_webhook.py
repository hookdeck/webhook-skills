import base64
import hashlib
import hmac
import json
import os
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient

# The webhook token Chatwork shows is base64; this one decodes to
# "chatwork-test-webhook-token-0001". The decoded bytes are the HMAC key.
TOKEN = "Y2hhdHdvcmstdGVzdC13ZWJob29rLXRva2VuLTAwMDE="
os.environ["CHATWORK_WEBHOOK_SECRET"] = TOKEN

from main import app, decode_chatwork_token, verify_chatwork_signature  # noqa: E402

client = TestClient(app)

# Known-answer vector (computed with openssl, not published by Chatwork):
# compact JSON of Chatwork's mention_to_me doc example, UTF-8.
VECTOR_BODY = '{"webhook_setting_id":"12345","webhook_event_type":"mention_to_me","webhook_event_time":1498028130,"webhook_event":{"from_account_id":123456,"to_account_id":1484814,"room_id":567890123,"message_id":"789012345","body":"[To:1484814]おかずはなんですか？","send_time":1498028125,"update_time":0}}'.encode("utf-8")
VECTOR_SIGNATURE = "oCrvCvDGeT6RyS2dRN4puorw4kFFTdiFHbYlYwVhxxw="
# What you get if you (wrongly) key with the token string instead of its decoded bytes
VECTOR_WRONG_KEY_SIGNATURE = "RcAJA70FSS9E9esT9d5jm4gia6IX0y7tNcHQFB+HDpI="

# message_created doc example
MESSAGE_PAYLOAD = {
    "webhook_setting_id": "12345",
    "webhook_event_type": "message_created",
    "webhook_event_time": 1498028130,
    "webhook_event": {
        "message_id": "789012345",
        "room_id": 567890123,
        "account_id": 1484814,
        "body": "お客様とのランチミーティング用のお弁当、発注完了しました。",
        "send_time": 1498028120,
        "update_time": 0,
    },
}
BODY = json.dumps(MESSAGE_PAYLOAD, ensure_ascii=False).encode("utf-8")
OTHER_TOKEN = base64.b64encode(b"another-webhook-token").decode()


def sign(body: bytes, token: str = TOKEN) -> str:
    """base64(HMAC-SHA256(base64_decode(token), rawBody))"""
    digest = hmac.new(base64.b64decode(token), body, hashlib.sha256).digest()
    return base64.b64encode(digest).decode()


def send(body: bytes, signature="__auto__", content_type="application/json", query=""):
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = sign(body)
    if signature is not None:
        headers["X-ChatWorkWebhookSignature"] = signature
    return client.post("/webhooks/chatwork" + query, content=body, headers=headers)


class TestVerifyChatworkSignature:
    def test_known_answer_vector(self):
        assert sign(VECTOR_BODY) == VECTOR_SIGNATURE
        assert verify_chatwork_signature(VECTOR_BODY, VECTOR_SIGNATURE, TOKEN)

    def test_rejects_undecoded_token_as_key(self):
        wrong = base64.b64encode(hmac.new(TOKEN.encode(), VECTOR_BODY, hashlib.sha256).digest()).decode()
        assert wrong == VECTOR_WRONG_KEY_SIGNATURE
        assert not verify_chatwork_signature(VECTOR_BODY, wrong, TOKEN)

    def test_rejects_other_token_or_tampered_body(self):
        assert not verify_chatwork_signature(VECTOR_BODY, sign(VECTOR_BODY, OTHER_TOKEN), TOKEN)
        tampered = VECTOR_BODY.replace("おかず".encode(), "ごはん".encode())
        assert not verify_chatwork_signature(tampered, VECTOR_SIGNATURE, TOKEN)

    def test_rejects_missing_values(self):
        assert not verify_chatwork_signature(VECTOR_BODY, None, TOKEN)
        assert not verify_chatwork_signature(VECTOR_BODY, "", TOKEN)
        assert not verify_chatwork_signature(VECTOR_BODY, VECTOR_SIGNATURE, None)
        assert not verify_chatwork_signature(VECTOR_BODY, VECTOR_SIGNATURE, "")

    def test_rejects_malformed_signatures(self):
        sig = VECTOR_SIGNATURE
        assert not verify_chatwork_signature(VECTOR_BODY, sig[:-1], TOKEN)
        assert not verify_chatwork_signature(VECTOR_BODY, sig.rstrip("="), TOKEN)
        assert not verify_chatwork_signature(VECTOR_BODY, sig[:43] + "!", TOKEN)
        assert not verify_chatwork_signature(VECTOR_BODY, " " + sig, TOKEN)
        assert not verify_chatwork_signature(VECTOR_BODY, sig + "\n", TOKEN)
        assert not verify_chatwork_signature(VECTOR_BODY, sig + sig, TOKEN)
        assert not verify_chatwork_signature(VECTOR_BODY, "sha256=" + sig, TOKEN)
        assert not verify_chatwork_signature(VECTOR_BODY, "é" * 44, TOKEN)
        assert not verify_chatwork_signature(VECTOR_BODY, sig.lower(), TOKEN)


class TestDecodeChatworkToken:
    def test_decodes_and_tolerates_trailing_newline(self):
        assert decode_chatwork_token(TOKEN) == b"chatwork-test-webhook-token-0001"
        assert decode_chatwork_token(TOKEN + "\n") == b"chatwork-test-webhook-token-0001"

    def test_rejects_missing_or_invalid(self):
        assert decode_chatwork_token(None) is None
        assert decode_chatwork_token("") is None
        assert decode_chatwork_token("not base64!") is None
        assert decode_chatwork_token("abc") is None


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_known_answer_vector_over_http(self):
        assert send(VECTOR_BODY, signature=VECTOR_SIGNATURE).status_code == 200

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "webhook_event_type": "message_created",  "webhook_event": { "body": "お弁当\\u3001発注" } }'.encode()
        assert send(raw).status_code == 200

    def test_tampered_body(self):
        tampered = BODY.replace(b"567890123", b"567890124")
        assert send(tampered, signature=sign(BODY)).status_code == 401

    def test_wrong_token(self):
        assert send(BODY, signature=sign(BODY, OTHER_TOKEN)).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-base64").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_query_parameter_when_header_absent(self):
        query = "?chatwork_webhook_signature=" + quote(sign(BODY), safe="")
        assert send(BODY, signature=None, query=query).status_code == 200

    def test_wrong_query_parameter(self):
        query = "?chatwork_webhook_signature=" + quote("A" * 43 + "=", safe="")
        assert send(BODY, signature=None, query=query).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event_type", ["message_created", "message_updated", "mention_to_me", "something_new"]
    )
    def test_acknowledges_event_types(self, event_type):
        body = json.dumps({**MESSAGE_PAYLOAD, "webhook_event_type": event_type}).encode()
        assert send(body).status_code == 200

    def test_missing_token_returns_500(self, monkeypatch):
        monkeypatch.delenv("CHATWORK_WEBHOOK_SECRET")
        assert send(BODY).status_code == 500
