import hashlib
import hmac
import json
import os

import pytest
from fastapi.testclient import TestClient

# Patreon webhook secrets are opaque strings, used as UTF-8 bytes.
SECRET = "test_webhook_secret"
os.environ["PATREON_WEBHOOK_SECRET"] = SECRET

from main import app, verify_patreon_signature  # noqa: E402

client = TestClient(app)

# Shaped like the members:* example payload in Patreon's docs
MEMBER_PAYLOAD = {
    "data": {
        "attributes": {
            "currently_entitled_amount_cents": 500,
            "full_name": "Platform",
            "last_charge_date": "2026-12-01T10:00:00.000+00:00",
            "last_charge_status": "Paid",
            "patron_status": "active_patron",
        },
        "id": "d485d5ac-6c82-42c6-9c08-c50cf01b73d7",
        "relationships": {
            "campaign": {"data": {"id": "123456", "type": "campaign"}},
            "user": {"data": {"id": "987654321", "type": "user"}},
        },
        "type": "member",
    },
    "included": [],
}
BODY = json.dumps(MEMBER_PAYLOAD).encode()


def sign(body: bytes, key: str = SECRET) -> str:
    """hex(HMAC-MD5(secret, rawBody))."""
    return hmac.new(key.encode(), body, hashlib.md5).hexdigest()


def send(body: bytes, event="members:pledge:create", signature="__auto__", content_type="application/json"):
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = sign(body)
    if signature is not None:
        headers["X-Patreon-Signature"] = signature
    if event is not None:
        headers["X-Patreon-Event"] = event
    return client.post("/webhooks/patreon", content=body, headers=headers)


class TestVerifyPatreonSignature:
    def test_known_answer_vector(self):
        # Computed independently:
        # printf '%s' "$BODY" | openssl dgst -md5 -hmac hereisaverycomplexsecret
        body = b'{"data":{"id":"d485d5ac-6c82-42c6-9c08-c50cf01b73d7","type":"member"}}'
        sig = "35035a444b69c1b1a1cfff4b392a740a"
        assert verify_patreon_signature(body, sig, "hereisaverycomplexsecret")
        assert not verify_patreon_signature(body, sig, "wrong")

    def test_accepts_valid_signature_in_either_case(self):
        assert verify_patreon_signature(BODY, sign(BODY), SECRET)
        assert verify_patreon_signature(BODY, sign(BODY).upper(), SECRET)

    def test_rejects_other_secret_tampered_body_or_sha256(self):
        assert not verify_patreon_signature(BODY, sign(BODY, "other"), SECRET)
        assert not verify_patreon_signature(b"{}", sign(BODY), SECRET)
        sha256 = hmac.new(SECRET.encode(), BODY, hashlib.sha256).hexdigest()
        assert not verify_patreon_signature(BODY, sha256, SECRET)

    def test_rejects_missing_values(self):
        assert not verify_patreon_signature(BODY, None, SECRET)
        assert not verify_patreon_signature(BODY, "", SECRET)
        assert not verify_patreon_signature(BODY, sign(BODY), None)
        assert not verify_patreon_signature(BODY, sign(BODY), "")

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY)
        assert not verify_patreon_signature(BODY, sig[:-1], SECRET)
        assert not verify_patreon_signature(BODY, sig + "0", SECRET)
        assert not verify_patreon_signature(BODY, sig[:31] + "g", SECRET)
        assert not verify_patreon_signature(BODY, "md5=" + sig, SECRET)
        assert not verify_patreon_signature(BODY, sig + "\n", SECRET)
        assert not verify_patreon_signature(BODY, f"{sig},{sig}", SECRET)
        assert not verify_patreon_signature(BODY, "é" * 32, SECRET)


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "data": { "type": "member",  "id": "abc", "attributes": { "full_name": "Zoë Ünïcode" } }, "included": [] }'.encode()
        assert send(raw).status_code == 200

    def test_tampered_body(self):
        tampered = BODY.replace(b"500", b"50000")
        assert send(tampered, signature=sign(BODY)).status_code == 401

    def test_wrong_secret(self):
        assert send(BODY, signature=sign(BODY, "wrong_secret")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-hex").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_secret_not_configured(self, monkeypatch):
        monkeypatch.delenv("PATREON_WEBHOOK_SECRET")
        assert send(BODY).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    def test_missing_event_header_is_acknowledged(self):
        assert send(BODY, event=None).status_code == 200

    def test_non_object_attributes(self):
        body = b'{"data": {"type": "member", "id": "1", "attributes": []}}'
        assert send(body, event="members:update").status_code == 200

    @pytest.mark.parametrize(
        "event",
        [
            "members:create", "members:update", "members:delete",
            "members:pledge:create", "members:pledge:update", "members:pledge:delete",
            "posts:publish", "posts:update", "posts:delete", "something:new",
        ],
    )
    def test_acknowledges_event_types(self, event):
        assert send(BODY, event=event).status_code == 200

    def test_post_payload(self):
        post = json.dumps(
            {"data": {"type": "post", "id": "1", "attributes": {"title": "Hello", "url": "/posts/hello-1"}}}
        ).encode()
        assert send(post, event="posts:publish").status_code == 200


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
