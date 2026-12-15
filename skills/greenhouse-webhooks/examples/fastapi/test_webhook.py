import hashlib
import hmac
import json
import os

import pytest
from fastapi.testclient import TestClient

# Greenhouse Secret keys are free-form strings you type when creating the web hook
SECRET = "test_greenhouse_secret_key"
os.environ["GREENHOUSE_WEBHOOK_SECRET"] = SECRET

from main import app, verify_greenhouse_signature  # noqa: E402

client = TestClient(app)

# Trimmed from the docs' "Candidate stage change" example
STAGE_CHANGE_PAYLOAD = {
    "action": "candidate_stage_change",
    "payload": {
        "application": {
            "id": 265277,
            "status": "active",
            "current_stage": {"id": 71416, "name": "Assessment"},
            "candidate": {"id": 265772, "first_name": "Giuseppe", "last_name": "Hurley"},
            "jobs": [{"id": 3485, "name": "Designer"}],
        }
    },
}
BODY = json.dumps(STAGE_CHANGE_PAYLOAD).encode()


def sign(body: bytes, key: str = SECRET) -> str:
    """'sha256 ' + hex(HMAC-SHA256(secret, rawBody))."""
    return "sha256 " + hmac.new(key.encode(), body, hashlib.sha256).hexdigest()


def send(body: bytes, signature="__auto__", content_type="application/json"):
    headers = {
        "Content-Type": content_type,
        "Greenhouse-Event-ID": "a1b2c3d4-0000-4000-8000-000000000000",
    }
    if signature == "__auto__":
        signature = sign(body)
    if signature is not None:
        headers["Signature"] = signature
    return client.post("/webhooks/greenhouse", content=body, headers=headers)


class TestVerifyGreenhouseSignature:
    def test_valid(self):
        assert verify_greenhouse_signature(BODY, sign(BODY), SECRET)

    def test_uppercase_hex_same_bytes(self):
        assert verify_greenhouse_signature(BODY, "sha256 " + sign(BODY)[7:].upper(), SECRET)

    def test_wrong_secret(self):
        assert not verify_greenhouse_signature(BODY, sign(BODY, "wrong_secret"), SECRET)

    def test_tampered_body(self):
        tampered = BODY.replace(b"Assessment", b"Offer")
        assert not verify_greenhouse_signature(tampered, sign(BODY), SECRET)

    def test_missing_values(self):
        assert not verify_greenhouse_signature(BODY, None, SECRET)
        assert not verify_greenhouse_signature(BODY, "", SECRET)
        assert not verify_greenhouse_signature(BODY, sign(BODY), None)
        assert not verify_greenhouse_signature(BODY, sign(BODY), "")

    @pytest.mark.parametrize(
        "mutate",
        [
            lambda s: s[7:],  # no prefix
            lambda s: "sha256=" + s[7:],  # wrong separator
            lambda s: "sha256  " + s[7:],  # two spaces
            lambda s: " " + s,  # leading space
            lambda s: s + " ",  # trailing space
            lambda s: s + "\n",  # trailing newline
            lambda s: "SHA256 " + s[7:],  # prefix case
            lambda s: "sha1 " + s[7:],  # other algorithm
            lambda s: s[:-1],  # short
            lambda s: s + "0",  # long
            lambda s: s[:-1] + "g",  # non-hex
            lambda s: f"{s}, {s}",  # list
        ],
    )
    def test_malformed(self, mutate):
        assert not verify_greenhouse_signature(BODY, mutate(sign(BODY)), SECRET)


class TestWebhookEndpoint:
    def test_valid(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_escaped_unicode_and_whitespace_verified_as_sent(self):
        # Greenhouse escapes HTML as <...; re-serializing would change these bytes
        raw = '{"action":"job_post_updated",  "payload":{"id":123,"title":"Désigner","content":"\\u003cp\\u003ehello\\u003c/p\\u003e"}}'.encode()
        assert send(raw).status_code == 200

    def test_tampered_body(self):
        assert send(BODY.replace(b"Assessment", b"Offer"), signature=sign(BODY)).status_code == 401

    def test_wrong_secret(self):
        assert send(BODY, signature=sign(BODY, "wrong_secret")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="sha256=not-hex").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_not_json(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "action",
        [
            "new_candidate_application",
            "candidate_stage_change",
            "hire_candidate",
            "reject_candidate",
            "offer_created",
            "interview_scheduled",
            "job_created",
            "ping",
        ],
    )
    def test_acknowledges_actions(self, action):
        body = json.dumps({**STAGE_CHANGE_PAYLOAD, "action": action}).encode()
        assert send(body).status_code == 200

    def test_hire_candidate_with_offer(self):
        hire = {
            "action": "hire_candidate",
            "payload": {
                "application": {
                    "id": 46194062,
                    "status": "hired",
                    "candidate": {"id": 35897443, "first_name": "Johnny", "last_name": "Smith"},
                    "offer": {"id": 2345, "starts_at": "2017-12-31"},
                }
            },
        }
        assert send(json.dumps(hire).encode()).status_code == 200


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
