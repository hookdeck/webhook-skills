import base64
import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

# Canonical base64 test keys, made with `openssl rand -base64 32`.
# (Zocdoc's docs example key g9Y9...3zR= is not canonical base64; don't use it.)
SHARED_KEY = "282q55MClpuv10ajgXmjtikD22WNFF7/VsVZyhps4ic="
OTHER_KEY = "caBoFYJqQQk1NznK7AmTV98O+lwIe0rBYif/pHe3qZ4="
DOCS_EXAMPLE_KEY = "g9Y9hjTUk9KKH7ffBRbtRmJYo2OISsdMK4flbfDa3zR="
os.environ["ZOCDOC_WEBHOOK_SECRET"] = SHARED_KEY
os.environ.pop("ZOCDOC_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, decode_zocdoc_key, verify_zocdoc_signature, is_timestamp_fresh  # noqa: E402

client = TestClient(app)
KEY = base64.b64decode(SHARED_KEY)

# Doc example payloads
APPOINTMENT_PAYLOAD = {
    "data": {
        "appointment_data": {
            "appointment_id": "62g4ar44-1yv9-0931-dl3t-e9c2174kks09",
            "appointment_updated_timestamp": "2023-06-14T17:06:54.9430804Z",
            "appointment_update_type": "updated",
            "changed_attributes": [
                {"attribute_path": "appointment.start_time"},
                {"attribute_path": "patient.uploaded_attachments", "attachment_type": "id_card"},
            ],
        },
        "data_type": "appointment_data",
    },
    "event_type": "appointment_updated",
    "webhook_timestamp": "2023-06-14T17:08:54.9430839Z",
}
INSURANCE_PAYLOAD = {
    "event_id": "evt_4f2c8a91d0b34e6f8a1c7d5e9b0f2a63",
    "event_type": "insurance_plans_updated",
    "event_time_utc": "2026-01-15T14:30:00Z",
    "changed_entities": [
        {"insurance_plan_id": "ip_5432", "changed_attributes": [{"attribute_path": "insurance_plan.name"}]},
    ],
}
BODY = json.dumps(APPOINTMENT_PAYLOAD).encode()


def sign(body: bytes, timestamp: str, shared_key: str = SHARED_KEY) -> str:
    """base64(HMAC-SHA256(base64-decoded key, "<timestamp>.<raw body>"))."""
    digest = hmac.new(
        base64.b64decode(shared_key), timestamp.encode() + b"." + body, hashlib.sha256
    ).digest()
    return base64.b64encode(digest).decode()


def now_seconds() -> str:
    return str(int(time.time()))


def send(body: bytes, timestamp="__now__", signature="__auto__", content_type="application/json"):
    if timestamp == "__now__":
        timestamp = now_seconds()
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = "v1:" + sign(body, timestamp or "")
    if signature is not None:
        headers["webhook-signature"] = signature
    if timestamp is not None:
        headers["webhook-timestamp"] = timestamp
    return client.post("/webhooks/zocdoc", content=body, headers=headers)


class TestDecodeZocdocKey:
    def test_decodes_canonical_key(self):
        assert decode_zocdoc_key(SHARED_KEY) == KEY
        assert decode_zocdoc_key(SHARED_KEY.rstrip("=")) == KEY

    def test_trims_surrounding_whitespace(self):
        assert decode_zocdoc_key(SHARED_KEY + "\n") == KEY
        assert decode_zocdoc_key("  " + SHARED_KEY + "\r\n") == KEY
        assert decode_zocdoc_key("   ") is None
        assert decode_zocdoc_key(SHARED_KEY[:10] + " " + SHARED_KEY[10:]) is None  # inner space

    def test_rejects_docs_example_key(self):
        assert decode_zocdoc_key(DOCS_EXAMPLE_KEY) is None

    def test_rejects_missing_or_invalid(self):
        assert decode_zocdoc_key(None) is None
        assert decode_zocdoc_key("") is None
        assert decode_zocdoc_key("not base64!") is None
        assert decode_zocdoc_key("abc-_def") is None
        assert decode_zocdoc_key("A") is None


class TestVerifyZocdocSignature:
    ts = "1686772989"

    def test_fixed_vector(self):
        # Zocdoc publishes no test vector; this one (computed independently in
        # Node and Python) guards against drift between examples.
        body = (
            b'{"event_type":"appointment_updated","data":{"data_type":"appointment_data","appointment_data":'
            b'{"appointment_id":"62g4ar44-1yv9-0931-dl3t-e9c2174kks09","appointment_update_type":"cancelled"}}}'
        )
        header = "v1:xF3wWeZlcbfuUf6Rm/9lL4STsTAEIg2CMvI9p2DShVo="
        assert verify_zocdoc_signature(body, header, "1686772989", KEY)

    def test_accepts_valid_and_any_matching_entry(self):
        good = sign(BODY, self.ts)
        bad = sign(BODY, self.ts, OTHER_KEY)
        assert verify_zocdoc_signature(BODY, f"v1:{good}", self.ts, KEY)
        assert verify_zocdoc_signature(BODY, f"v1:{good};v2:{good}", self.ts, KEY)
        assert verify_zocdoc_signature(BODY, f"v1:{bad};v2:{good}", self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, f"v1:{bad};v2:{bad}", self.ts, KEY)

    def test_rejects_other_key_text_key_timestamp_or_body(self):
        text_keyed = base64.b64encode(
            hmac.new(SHARED_KEY.encode(), self.ts.encode() + b"." + BODY, hashlib.sha256).digest()
        ).decode()
        assert not verify_zocdoc_signature(BODY, "v1:" + sign(BODY, self.ts, OTHER_KEY), self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, "v1:" + text_keyed, self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, "v1:" + sign(BODY, self.ts), "1686772990", KEY)
        assert not verify_zocdoc_signature(b"{}", "v1:" + sign(BODY, self.ts), self.ts, KEY)

    def test_rejects_missing_values(self):
        header = "v1:" + sign(BODY, self.ts)
        assert not verify_zocdoc_signature(BODY, None, self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, "", self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, header, None, KEY)
        assert not verify_zocdoc_signature(BODY, header, "", KEY)
        assert not verify_zocdoc_signature(BODY, header, self.ts, None)

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY, self.ts)
        assert not verify_zocdoc_signature(BODY, sig, self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, f"v1={sig}", self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, f"v1:{sig[:-1]}", self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, f"v1:{sig.rstrip('=')}", self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, f"v1:{sig[:43]}!", self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, f"v1:{sig},v2:{sig}", self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, f" v1:{sig}", self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, f"v1:{sig}\n", self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, f"v1:{sig.lower()}", self.ts, KEY)
        assert not verify_zocdoc_signature(BODY, "v1:" + "é" * 44, self.ts, KEY)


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


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_documented_v1_v2_header(self):
        ts = now_seconds()
        sig = sign(BODY, ts)
        assert send(BODY, timestamp=ts, signature=f"v1:{sig};v2:{sig}").status_code == 200

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "event_type": "appointment_updated",  "data": {"appointment_data": {"appointment_id": "a1", "note": "héllo"}} }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, timestamp="1686772989").status_code == 200

    def test_tampered_body(self):
        ts = now_seconds()
        tampered = BODY.replace(b"updated", b"cancelled", 1)
        assert send(tampered, timestamp=ts, signature="v1:" + sign(BODY, ts)).status_code == 401

    def test_wrong_key(self):
        ts = now_seconds()
        assert send(BODY, timestamp=ts, signature="v1:" + sign(BODY, ts, OTHER_KEY)).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-a-signature").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_timestamp(self):
        assert send(BODY, timestamp=None, signature="v1:" + sign(BODY, "")).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "payload",
        [
            APPOINTMENT_PAYLOAD,
            INSURANCE_PAYLOAD,
            {
                **INSURANCE_PAYLOAD,
                "event_type": "insurance_carriers_updated",
                "changed_entities": [
                    {"insurance_carrier_id": "ic_440", "changed_attributes": [{"attribute_path": "insurance_carrier.name"}]}
                ],
            },
            {"event_type": "something_new"},
        ],
        ids=["appointment_updated", "insurance_plans_updated", "insurance_carriers_updated", "something_new"],
    )
    def test_acknowledges_event_types(self, payload):
        assert send(json.dumps(payload).encode()).status_code == 200


class TestKeyWithSurroundingWhitespace:
    def test_trailing_newline_is_trimmed_and_verifies(self, monkeypatch):
        monkeypatch.setenv("ZOCDOC_WEBHOOK_SECRET", SHARED_KEY + "\n")
        assert send(BODY).status_code == 200


class TestMisconfiguredKey:
    def test_missing_key(self, monkeypatch):
        monkeypatch.delenv("ZOCDOC_WEBHOOK_SECRET")
        assert send(BODY).status_code == 500

    def test_docs_example_key(self, monkeypatch):
        monkeypatch.setenv("ZOCDOC_WEBHOOK_SECRET", DOCS_EXAMPLE_KEY)
        assert send(BODY).status_code == 500


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("ZOCDOC_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_stale_timestamp_rejected_even_when_signed(self):
        stale = str(int(time.time()) - 3600)
        assert send(BODY, timestamp=stale).status_code == 401
