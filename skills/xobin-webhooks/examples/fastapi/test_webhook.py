import base64
import hashlib
import hmac
import json
import os

import pytest
from fastapi.testclient import TestClient

# The secret is the custom webhook secret (or the company API key), used as UTF-8
SECRET = "company-wide-signing-secret"
os.environ["XOBIN_WEBHOOK_SECRET"] = SECRET

from main import app, verify_xobin_signature  # noqa: E402

client = TestClient(app)

# Known-answer vector, computed with the verify_webhook function from Xobin's docs
VECTOR_BODY = b'{"event":"tracks.applicant.completed","event_id":"550e8400-e29b-41d4-a716-446655440000"}'
VECTOR_SIGNATURE = "YhiQiOYbFEhB3AzGZe5PBP04m_5Zs8Pq5DU2P4OX49M"

# Trimmed from the sample payload in Xobin's docs
APPLICANT_PAYLOAD = {
    "event": "tracks.applicant.completed",
    "event_id": "550e8400-e29b-41d4-a716-446655440000",
    "occurred_at": "2026-07-06T10:30:00+00:00",
    "company_id": 123,
    "track": {"id": 456, "title": "Backend Engineer", "job_details": {}},
    "stage": {
        "stage_id": "65a1b2c3d4e5f6789abcdef0",
        "name": "Applied",
        "type": "job",
        "color": "#4CAF50",
        "source_id": None,
    },
    "applicant": {
        "application_id": 789,
        "candidate_id": 101,
        "name": "Jane Candidate",
        "email": "jane@example.com",
        "invite_status": "Completed",
        "fit_score": 82,
        "fields": [],
    },
    "source": "public_apply",
}
BODY = json.dumps(APPLICANT_PAYLOAD).encode()


def sign(body: bytes, key: str = SECRET) -> str:
    """base64url(HMAC-SHA256(secret, rawBody)), unpadded."""
    digest = hmac.new(key.encode("utf-8"), body, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def send(body: bytes, signature="__auto__", event=None, content_type="application/json"):
    headers = {"Content-Type": content_type, "x-company-id": "123"}
    if signature == "__auto__":
        signature = sign(body)
    if signature is not None:
        headers["x-xobin-signature"] = signature
    if event:
        headers["x-xobin-event"] = event
    return client.post("/webhooks/xobin", content=body, headers=headers)


class TestVerifyXobinSignature:
    def test_known_answer_vector(self):
        assert sign(VECTOR_BODY) == VECTOR_SIGNATURE
        assert verify_xobin_signature(VECTOR_BODY, VECTOR_SIGNATURE, SECRET)

    def test_accepts_valid_signature(self):
        assert verify_xobin_signature(BODY, sign(BODY), SECRET)

    def test_rejects_wrong_secret_or_tampered_body(self):
        assert not verify_xobin_signature(BODY, sign(BODY, "wrong_secret"), SECRET)
        assert not verify_xobin_signature(BODY.replace(b"123", b"999"), sign(BODY), SECRET)

    def test_rejects_missing_values(self):
        assert not verify_xobin_signature(BODY, None, SECRET)
        assert not verify_xobin_signature(BODY, "", SECRET)
        assert not verify_xobin_signature(BODY, sign(BODY), None)
        assert not verify_xobin_signature(BODY, sign(BODY), "")

    def test_rejects_malformed_signatures(self):
        standard = VECTOR_SIGNATURE.replace("-", "+").replace("_", "/") + "="
        for bad in [
            standard,  # padded standard base64
            VECTOR_SIGNATURE + "=",
            VECTOR_SIGNATURE[:-1],
            " " + VECTOR_SIGNATURE,
            VECTOR_SIGNATURE + "\n",
            "sha256=" + VECTOR_SIGNATURE,
            "a" * 64,
            "é" * 43,
            VECTOR_SIGNATURE.lower(),
        ]:
            assert not verify_xobin_signature(VECTOR_BODY, bad, SECRET), bad


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY, event="tracks.applicant.completed")
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_known_answer_vector_end_to_end(self):
        assert send(VECTOR_BODY, signature=VECTOR_SIGNATURE).status_code == 200

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "event": "tracks.applicant.completed",  "applicant": { "name": "Zoë Ångström" } }'.encode()
        assert send(raw).status_code == 200

    def test_tampered_body(self):
        assert send(BODY.replace(b"Backend", b"Frontend"), signature=sign(BODY)).status_code == 401

    def test_wrong_secret(self):
        assert send(BODY, signature=sign(BODY, "wrong_secret")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-a-signature!").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_signed_body_that_is_not_a_json_object(self):
        assert send(b"not json").status_code == 400
        assert send(b"[]").status_code == 400

    def test_event_header_fallback(self):
        rest = {k: v for k, v in APPLICANT_PAYLOAD.items() if k != "event"}
        body = json.dumps(rest).encode()
        assert send(body, event="tracks.applicant.completed").status_code == 200

    @pytest.mark.parametrize("event", ["assessments.create", "assessments.updates", "something.new"])
    def test_acknowledges_events(self, event):
        body = json.dumps({"event": event, "data": {"assessment_id": 12345, "status": "live"}}).encode()
        assert send(body).status_code == 200

    def test_workflow_payload_without_event_field(self):
        body = json.dumps({"id": 2196821, "assessment_id": 53280, "started_at": 1737521866717}).encode()
        assert send(body).status_code == 200


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
