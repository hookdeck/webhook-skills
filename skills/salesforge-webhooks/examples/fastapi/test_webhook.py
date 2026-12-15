import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

# Salesforge signing secrets look like whsec_<base64url>. The WHOLE string,
# prefix included, is the HMAC key (it is not decoded). This is the secret
# from Salesforge's published test vector.
SECRET = "whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["SALESFORGE_WEBHOOK_SECRET"] = SECRET
os.environ.pop("SALESFORGE_WEBHOOK_TOLERANCE_SECONDS", None)

from main import (  # noqa: E402
    app,
    is_timestamp_fresh,
    parse_signature_header,
    verify_salesforge_signature,
)

client = TestClient(app)

# Published test vector:
# https://developer.salesforge.ai/products/salesforge/verify-webhook-signatures
VECTOR_EVENT_ID = "wh_0123456789abcdef"
VECTOR_HEADER = "t=1754563200,v1=d35d432699cc9e59eb73da4396b9a3a96003ba6a9ae259256d270ff3c8f24207"
VECTOR_BODY = b'{"webhookInfo":{"type":"email_sent"}}'

EVENT_ID = "wh_0123456789abcdef"
BODY = json.dumps({"webhookInfo": {"type": "email_sent"}}).encode()


def sign(body: bytes, event_id: str, t: str, key: str = SECRET) -> str:
    """hex(HMAC-SHA256(whole secret, event_id + "." + t + "." + raw body))"""
    return hmac.new(key.encode(), f"{event_id}.{t}.".encode() + body, hashlib.sha256).hexdigest()


def header(body: bytes, event_id: str = EVENT_ID, t: str = None, key: str = SECRET) -> str:
    t = t or str(int(time.time()))
    return f"t={t},v1={sign(body, event_id, t, key)}"


def send(body: bytes, event_id="__default__", signature="__auto__", content_type="application/json"):
    if event_id == "__default__":
        event_id = EVENT_ID
    if signature == "__auto__":
        signature = header(body, event_id or "")
    headers = {"Content-Type": content_type}
    if signature is not None:
        headers["X-SalesforgeAI-Webhook-Signature"] = signature
    if event_id is not None:
        headers["X-SalesforgeAI-Webhook-Event-ID"] = event_id
    return client.post("/webhooks/salesforge", content=body, headers=headers)


class TestPublishedVector:
    def test_verifies(self):
        assert verify_salesforge_signature(VECTOR_BODY, VECTOR_HEADER, VECTOR_EVENT_ID, SECRET)

    def test_one_byte_changes_fail(self):
        assert not verify_salesforge_signature(VECTOR_BODY, VECTOR_HEADER, VECTOR_EVENT_ID, SECRET[:-1] + "g")
        assert not verify_salesforge_signature(VECTOR_BODY, VECTOR_HEADER, "wh_0123456789abcdeg", SECRET)
        assert not verify_salesforge_signature(
            VECTOR_BODY.replace(b"sent", b"sens"), VECTOR_HEADER, VECTOR_EVENT_ID, SECRET
        )

    def test_stripped_prefix_fails(self):
        assert not verify_salesforge_signature(
            VECTOR_BODY, VECTOR_HEADER, VECTOR_EVENT_ID, SECRET[len("whsec_"):]
        )

    def test_endpoint_accepts_with_timestamp_check_off(self):
        res = send(VECTOR_BODY, event_id=VECTOR_EVENT_ID, signature=VECTOR_HEADER)
        assert res.status_code == 200


def test_parse_signature_header():
    assert parse_signature_header("t=1,v1=ab=cd,x=y") == {"t": ["1"], "v1": ["ab=cd"]}


class TestVerifySalesforgeSignature:
    t = "1754563200"

    def test_accepts_valid_signature(self):
        assert verify_salesforge_signature(BODY, header(BODY, t=self.t), EVENT_ID, SECRET)

    def test_rejects_wrong_secret_event_id_timestamp_or_body(self):
        assert not verify_salesforge_signature(BODY, header(BODY, t=self.t, key="whsec_other"), EVENT_ID, SECRET)
        assert not verify_salesforge_signature(BODY, header(BODY, t=self.t), "wh_other", SECRET)
        sig = sign(BODY, EVENT_ID, self.t)
        assert not verify_salesforge_signature(BODY, f"t=1754563201,v1={sig}", EVENT_ID, SECRET)
        assert not verify_salesforge_signature(b"{}", header(BODY, t=self.t), EVENT_ID, SECRET)

    def test_rejects_missing_values(self):
        h = header(BODY, t=self.t)
        assert not verify_salesforge_signature(BODY, None, EVENT_ID, SECRET)
        assert not verify_salesforge_signature(BODY, "", EVENT_ID, SECRET)
        assert not verify_salesforge_signature(BODY, h, None, SECRET)
        assert not verify_salesforge_signature(BODY, h, "", SECRET)
        assert not verify_salesforge_signature(BODY, h, EVENT_ID, None)
        assert not verify_salesforge_signature(BODY, h, EVENT_ID, "")

    @pytest.mark.parametrize(
        "make_bad",
        [
            lambda t, sig: f"v1={sig}",  # no t
            lambda t, sig: f"t={t}",  # no v1
            lambda t, sig: f"t={t},t={t},v1={sig}",  # two t
            lambda t, sig: f"t=abc,v1={sig}",
            lambda t, sig: f"t={t},v1={sig[:-1]}",  # short
            lambda t, sig: f"t={t},v1={sig}0",  # long
            lambda t, sig: f"t={t},v1={sig[:-1]}z",  # not hex
            lambda t, sig: f"t={t},v1={sig.upper()}",  # not lowercase
            lambda t, sig: f"t={t}, v1={sig}",  # not trimmed
            lambda t, sig: sig,  # bare digest
        ],
    )
    def test_rejects_malformed_headers(self, make_bad):
        sig = sign(BODY, EVENT_ID, self.t)
        assert not verify_salesforge_signature(BODY, make_bad(self.t, sig), EVENT_ID, SECRET)


class TestIsTimestampFresh:
    now = 1754563200

    def test_off_by_default(self):
        assert is_timestamp_fresh("1", None, self.now)
        assert is_timestamp_fresh("1", 0, self.now)

    def test_uses_seconds_when_enabled(self):
        assert is_timestamp_fresh(str(self.now - 299), 300, self.now)
        assert not is_timestamp_fresh(str(self.now - 301), 300, self.now)
        assert not is_timestamp_fresh(str(self.now + 301), 300, self.now)
        assert not is_timestamp_fresh("not-a-number", 300, self.now)


class TestEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_raw_bytes_whatever_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_body_that_would_not_survive_reserialization(self):
        raw = '{ "webhookInfo": { "type": "email_replied" },  "note": "héllo" }'.encode("utf-8")
        assert send(raw).status_code == 200

    def test_tampered_body(self):
        assert send(b'{"webhookInfo":{"type":"email_bounced"}}', signature=header(BODY)).status_code == 401

    def test_wrong_secret(self):
        assert send(BODY, signature=header(BODY, key="whsec_wrong")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-a-signature").status_code == 401

    def test_missing_signature_header(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_event_id_header(self):
        assert send(BODY, event_id=None, signature=header(BODY, "")).status_code == 401

    def test_signed_body_not_json(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event_type",
        [
            "email_sent",
            "email_replied",
            "lead_replied",
            "email_bounced",
            "contact_unsubscribed",
            "email_opened",
            "something_new",
        ],
    )
    def test_acknowledges_event_types(self, event_type):
        body = json.dumps({"webhookInfo": {"type": event_type}}).encode()
        assert send(body).status_code == 200


class TestWithTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("SALESFORGE_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_accepts_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_rejects_stale_timestamp_even_when_signed(self):
        res = send(VECTOR_BODY, event_id=VECTOR_EVENT_ID, signature=VECTOR_HEADER)
        assert res.status_code == 401


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
