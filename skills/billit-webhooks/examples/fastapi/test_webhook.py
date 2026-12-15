import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

SECRET = "test_billit_webhook_secret"
os.environ["BILLIT_WEBHOOK_SECRET"] = SECRET
os.environ.pop("BILLIT_WEBHOOK_TOLERANCE_SECONDS", None)

from main import (  # noqa: E402
    app,
    describe_billit_event,
    is_timestamp_fresh,
    parse_billit_signature,
    verify_billit_signature,
)

client = TestClient(app)

# Documented Message webhook ("Sent" status update)
MESSAGE_PAYLOAD = {
    "UpdatedEntityID": 1127664,
    "UpdatedEntityType": "Message",
    "WebhookUpdateTypeTC": "U",
    "EntityDetail": {
        "OrderMessage": {
            "OrderID": 2816799,
            "FileID": "4809a574-3887-411b-9792-66e0be48d99c",
            "CreationDate": "2026-06-30T16:52:06.21",
            "TransportType": "Peppol",
            "Success": True,
            "Trials": 0,
            "Destination": "0225:127362116_DEMO",
            "MessageDirection": "Outgoing",
        },
        "AdditionalMessageInformation": {"EInvoiceFlowState": "Sent"},
    },
}
BODY = json.dumps(MESSAGE_PAYLOAD).encode()
TS = "1657133145"


def now_seconds() -> str:
    return str(int(time.time()))


def sign(body: bytes, timestamp: str, key: str = SECRET) -> str:
    """hex(HMAC-SHA256(secret, "<t>." + rawBody))"""
    return hmac.new(key.encode(), timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()


def header(body: bytes, timestamp: str = None, key: str = SECRET) -> str:
    timestamp = timestamp or now_seconds()
    return f"t={timestamp},s={sign(body, timestamp, key)}"


def send(body: bytes, signature_header="__auto__", content_type="application/json"):
    headers = {"Content-Type": content_type}
    if signature_header == "__auto__":
        signature_header = header(body)
    if signature_header is not None:
        headers["Billit-Signature"] = signature_header
    return client.post("/webhooks/billit", content=body, headers=headers)


class TestParseBillitSignature:
    def test_splits_on_comma_then_first_equals(self):
        assert parse_billit_signature("t=1657133145,s=abc") == ("1657133145", ["abc"])

    def test_rejects_missing_parts(self):
        assert parse_billit_signature(None) is None
        assert parse_billit_signature("") is None
        assert parse_billit_signature("s=abc") is None
        assert parse_billit_signature("t=1657133145") is None
        assert parse_billit_signature("t=abc,s=abc") is None


class TestVerifyBillitSignature:
    def test_accepts_valid_signature(self):
        assert verify_billit_signature(BODY, header(BODY, TS), SECRET)

    def test_rejects_wrong_secret(self):
        assert not verify_billit_signature(BODY, header(BODY, TS, "wrong_secret"), SECRET)

    def test_rejects_tampered_body(self):
        assert not verify_billit_signature(b"{}", header(BODY, TS), SECRET)

    def test_rejects_changed_timestamp(self):
        assert not verify_billit_signature(BODY, f"t=1657133146,s={sign(BODY, TS)}", SECRET)

    def test_rejects_missing_values(self):
        assert not verify_billit_signature(BODY, None, SECRET)
        assert not verify_billit_signature(BODY, "", SECRET)
        assert not verify_billit_signature(BODY, header(BODY, TS), None)
        assert not verify_billit_signature(BODY, header(BODY, TS), "")

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY, TS)
        assert not verify_billit_signature(BODY, f"t={TS},s={sig[:-1]}", SECRET)
        assert not verify_billit_signature(BODY, f"t={TS},s={sig}00", SECRET)
        assert not verify_billit_signature(BODY, f"t={TS},s={sig[:63]}g", SECRET)
        assert not verify_billit_signature(BODY, f"t={TS},s=sha256={sig}", SECRET)
        assert not verify_billit_signature(BODY, f"t={TS},s=", SECRET)
        assert not verify_billit_signature(BODY, f"t={TS},s={sig}\n", SECRET)
        assert not verify_billit_signature(BODY, f"t={TS},s={'é' * 64}", SECRET)
        assert not verify_billit_signature(BODY, sig, SECRET)

    def test_accepts_uppercase_spaced_and_multiple(self):
        sig = sign(BODY, TS)
        assert verify_billit_signature(BODY, f"t={TS},s={sig.upper()}", SECRET)
        assert verify_billit_signature(BODY, f"t={TS}, s={sig}", SECRET)
        assert verify_billit_signature(BODY, f"t={TS},s={'0' * 64},s={sig}", SECRET)


class TestIsTimestampFresh:
    now = 1700000000

    def test_off_by_default(self):
        assert is_timestamp_fresh("1", None, self.now)
        assert is_timestamp_fresh("1", 0, self.now)

    def test_uses_seconds_when_enabled(self):
        assert is_timestamp_fresh(str(self.now - 299), 300, self.now)
        assert not is_timestamp_fresh(str(self.now - 301), 300, self.now)
        assert not is_timestamp_fresh(str(self.now + 301), 300, self.now)
        assert not is_timestamp_fresh("not-a-number", 300, self.now)


class TestDescribeBillitEvent:
    def test_documented_message_payload(self):
        assert describe_billit_event(MESSAGE_PAYLOAD) == {
            "entity_type": "Message",
            "update_type": "U",
            "entity_id": 1127664,
            "order_id": 2816799,
            "flow_state": "Sent",
        }

    def test_falls_back_to_entity_type_and_order_id(self):
        info = describe_billit_event({"OrderID": 12345, "EntityType": "Order"})
        assert info["entity_type"] == "Order"
        assert info["entity_id"] == 12345


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "UpdatedEntityID": 1,  "UpdatedEntityType": "Message", "WebhookUpdateTypeTC": "I", "Note": "Liège" }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, signature_header=header(BODY, TS)).status_code == 200

    def test_tampered_body(self):
        tampered = BODY.replace(b"Sent", b"Refused")
        assert send(tampered, signature_header=header(BODY)).status_code == 401

    def test_wrong_secret(self):
        assert send(BODY, signature_header=header(BODY, key="wrong_secret")).status_code == 401

    def test_malformed_header(self):
        assert send(BODY, signature_header="not-a-signature").status_code == 401

    def test_missing_header(self):
        assert send(BODY, signature_header=None).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "entity_type,update_type",
        [
            ("Order", "I"), ("Order", "U"), ("Order", "D"),
            ("Message", "I"), ("Message", "U"), ("Something", "I"),
        ],
    )
    def test_acknowledges_entity_and_update_types(self, entity_type, update_type):
        body = json.dumps(
            {**MESSAGE_PAYLOAD, "UpdatedEntityType": entity_type, "WebhookUpdateTypeTC": update_type}
        ).encode()
        assert send(body).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("BILLIT_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_stale_timestamp_rejected_even_when_signed(self):
        stale = str(int(time.time()) - 3600)
        assert send(BODY, signature_header=header(BODY, stale)).status_code == 401


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
