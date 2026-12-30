import base64
import hashlib
import hmac
import json
import os
import time
import uuid

import pytest
from fastapi.testclient import TestClient

SECRET = "whsec_MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="

# Set test environment variables before importing app
os.environ["ZERNIO_WEBHOOK_SECRET"] = SECRET

from main import app, processed_events, read_event, verify_zernio_webhook  # noqa: E402

client = TestClient(app)

EVENT_UUID = "3f0c1c2e-6c4a-4d3e-9b1f-2a7d8e9f0a1b"
V2_EVENT_ID = "evt_3f0c1c2e6c4a4d3e9b1f2a7d8e9f0a1b"
V2_KEY = base64.b64decode(SECRET[len("whsec_"):])


def v2_headers(body: str, key: bytes = V2_KEY, event_id: str = V2_EVENT_ID, timestamp=None) -> dict:
    """Sign a body as Zernio signs v2 webhooks. `key` is the decoded key of the secret."""
    timestamp = int(time.time()) if timestamp is None else timestamp
    digest = hmac.new(key, f"{event_id}.{timestamp}.{body}".encode("utf-8"), hashlib.sha256).digest()
    return {
        "webhook-id": event_id,
        "webhook-timestamp": str(timestamp),
        "webhook-signature": f"v1,{base64.b64encode(digest).decode()}",
    }


def v1_headers(body: str, secret: str = SECRET, header: str = "x-zernio-signature") -> dict:
    """Sign a body as Zernio signs v1 webhooks: the whole secret is the key, as text."""
    return {header: hmac.new(secret.encode("utf-8"), body.encode("utf-8"), hashlib.sha256).hexdigest()}


V2_POST = {
    "id": "p1",
    "scheduledFor": "2027-01-01T17:00:00.000Z",
    "platforms": [
        {
            "id": "leg1",
            "platform": "instagram",
            "accountId": "a1",
            "platformPostUrl": None,
            "error": {"message": "Bad media", "category": "user_content", "source": "user"},
        },
        {
            "id": "leg2",
            "platform": "tiktok",
            "accountId": "a2",
            "platformPostUrl": "https://tiktok.com/x",
            "error": None,
        },
    ],
}
V2_ACCOUNT = {"id": "a1", "platform": "instagram", "username": "acme"}

V1_FAILURE = {"error": "Bad media", "errorCategory": "user_content"}
V1_POST = {
    "id": "p1",
    "scheduledFor": "2027-01-01T17:00:00.000Z",
    "platforms": [
        {"platform": "instagram", "accountId": "a1", **V1_FAILURE},
        {"platform": "tiktok", "accountId": "a2", "publishedUrl": "https://tiktok.com/x"},
    ],
}
V1_ACCOUNT = {"accountId": "a1", "platform": "instagram", "username": "acme"}
V1_DISCONNECTED = {**V1_ACCOUNT, "disconnectionType": "unintentional", "reason": "token expired"}

FAILED = {
    "platform": "instagram",
    "account_id": "a1",
    "url": None,
    "error": "Bad media",
    "error_category": "user_content",
}
PUBLISHED = {
    "platform": "tiktok",
    "account_id": "a2",
    "url": "https://tiktok.com/x",
    "error": None,
    "error_category": None,
}
POST = {"object_id": "p1", "scheduled_for": "2027-01-01T17:00:00.000Z", "targets": [FAILED, PUBLISHED]}
REASON = {"type": "unintentional", "message": "token expired"}

# The same event in both formats: (event, v2 data, v1 fields, what read_event returns)
EVENTS = [
    ("post.scheduled", {"object": V2_POST}, {"post": V1_POST}, POST),
    ("post.published", {"object": V2_POST}, {"post": V1_POST}, POST),
    ("post.partial", {"object": V2_POST}, {"post": V1_POST}, POST),
    ("post.failed", {"object": V2_POST}, {"post": V1_POST}, POST),
    (
        "post.platform.published",
        {"object": V2_POST, "legId": "leg2"},
        {
            "post": V1_POST,
            "platform": {"name": "tiktok", "publishedUrl": "https://tiktok.com/x"},
            "account": {"accountId": "a2"},
        },
        {"object_id": "p1", "account_id": "a2", "targets": [PUBLISHED]},
    ),
    (
        "post.platform.failed",
        {"object": V2_POST, "legId": "leg1"},
        {"post": V1_POST, "platform": {"name": "instagram", **V1_FAILURE}, "account": V1_ACCOUNT},
        {"object_id": "p1", "account_id": "a1", "targets": [FAILED]},
    ),
    (
        "post.tiktok.url_resolved",
        {"object": V2_POST, "legId": "leg2"},
        {
            "post": V1_POST,
            "platform": {"name": "tiktok", "publishedUrl": "https://tiktok.com/x"},
            "account": {"accountId": "a2"},
        },
        {"object_id": "p1", "account_id": "a2", "targets": [PUBLISHED]},
    ),
    (
        "message.received",
        {"object": {"id": "m1", "platform": "instagram", "accountId": "a1", "message": "hi"}},
        {"message": {"id": "m1", "platform": "instagram", "text": "hi"}, "account": V1_ACCOUNT},
        {"account_id": "a1", "platform": "instagram", "text": "hi"},
    ),
    (
        "comment.received",
        {"object": {"id": "a1:post9:c1", "platform": "instagram", "message": "nice"}},
        {
            "comment": {"id": "c1", "platform": "instagram", "text": "nice"},
            "post": {"id": "p1"},
            "account": V1_ACCOUNT,
        },
        {"account_id": "a1", "platform": "instagram", "text": "nice"},
    ),
    (
        "account.connected",
        {"object": V2_ACCOUNT},
        {"account": V1_ACCOUNT},
        {"account_id": "a1", "platform": "instagram", "username": "acme"},
    ),
    (
        "account.disconnected",
        {"object": V2_ACCOUNT, "reason": REASON},
        {"account": V1_DISCONNECTED},
        {"account_id": "a1", "reason": REASON},
    ),
    (
        "webhook.test",
        {"object": {"id": "w1", "name": "Production"}},
        {"message": "This is a test webhook from Zernio"},
        {"targets": []},
    ),
    # not handled by name; `platform` is a string here
    ("managed_ads.account.ready", {"object": {"id": "x1"}}, {"platform": "googleads"}, {"targets": []}),
    # `platforms` is a list of names here
    ("creator_campaign.closed", {"object": {"id": "x2", "platforms": ["tiktok"]}}, {}, {"targets": []}),
]

# What the handler prints for each event
LOGS = {
    "webhook.test": "Test event received",
    "post.scheduled": "Post p1 scheduled for 2027-01-01T17:00:00.000Z",
    "post.published": "Post p1 published",
    "post.partial": "Post p1 published on some platforms only",
    "post.failed": "Post p1 failed on every platform",
    "post.platform.published": "Post p1 published on tiktok",
    "post.platform.failed": "Post p1 failed on instagram: Bad media",
    "post.tiktok.url_resolved": "Unhandled event: post.tiktok.url_resolved",
    "message.received": "Message on instagram: hi",
    "comment.received": "Comment received on account a1: nice",
    "account.connected": "Account connected: instagram @acme",
    "account.disconnected": "Account disconnected (unintentional): token expired",
    "managed_ads.account.ready": "Unhandled event: managed_ads.account.ready",
    "creator_campaign.closed": "Unhandled event: creator_campaign.closed",
}


def v2_payload(event_type: str, data: dict, **extra) -> dict:
    return {
        "id": V2_EVENT_ID,
        "type": event_type,
        "apiVersion": 2,
        "createdAt": "2027-01-01T17:00:00.000Z",
        "data": data,
        **extra,
    }


def v1_payload(event: str, fields: dict, **extra) -> dict:
    return {"id": EVENT_UUID, "event": event, "timestamp": "2027-01-01T17:00:00.000Z", **fields, **extra}


def post(body: str, headers: dict):
    return client.post(
        "/webhooks/zernio",
        content=body.encode("utf-8"),
        headers={"Content-Type": "application/json", **headers},
    )


def verify(body: str, headers: dict, secret) -> bool:
    return verify_zernio_webhook(body.encode("utf-8"), headers, secret)


@pytest.fixture(autouse=True)
def reset(monkeypatch):
    processed_events.clear()
    monkeypatch.delenv("ZERNIO_WEBHOOK_TOLERANCE_SECONDS", raising=False)


class TestVerifyV2:
    BODY = f'{{"id":"{V2_EVENT_ID}","type":"post.published","apiVersion":2}}'

    # Known answers made with Zernio's own signer, so the tests do not only check themselves
    SIGNATURE = "v1,ZF4st4gH/Xp0bxf5kBGRx8dfYzkhp+pKm24r5i/ou3M="
    OWN_SECRET_SIGNATURE = "v1,y2aDP7pZWV88rkUoaM5/OO/CvhLTd4VG7s0/knzE7aI="

    @staticmethod
    def known(signature: str, event_id: str = V2_EVENT_ID, timestamp: str = "1798822800") -> dict:
        return {"webhook-id": event_id, "webhook-timestamp": timestamp, "webhook-signature": signature}

    def test_generated_secret(self):
        assert verify(self.BODY, self.known(self.SIGNATURE), SECRET) is True

    def test_secret_of_your_own(self):
        assert verify(self.BODY, self.known(self.OWN_SECRET_SIGNATURE), "my-own-secret") is True

    def test_whsec_secret_that_is_not_base64_is_text(self):
        secret = "whsec_not base64!"
        assert verify(self.BODY, v2_headers(self.BODY, key=secret.encode()), secret) is True

    def test_any_matching_entry(self):
        headers = self.known(f"v1,{'A' * 43}= {self.SIGNATURE}")
        assert verify(self.BODY, headers, SECRET) is True

    def test_key_that_is_the_whole_whsec_text(self):
        assert verify(self.BODY, v2_headers(self.BODY, key=SECRET.encode()), SECRET) is False

    def test_secret_with_no_key(self):
        assert verify(self.BODY, v2_headers(self.BODY, key=b""), "whsec_") is False

    def test_mismatches(self):
        assert verify(self.BODY + " ", self.known(self.SIGNATURE), SECRET) is False
        assert verify(self.BODY, self.known(self.SIGNATURE, event_id="evt_other"), SECRET) is False
        assert verify(self.BODY, self.known(self.SIGNATURE, timestamp="1798822801"), SECRET) is False
        assert verify(self.BODY, self.known(self.SIGNATURE, event_id=""), SECRET) is False
        assert verify(self.BODY, self.known(self.SIGNATURE[3:]), SECRET) is False
        assert verify(self.BODY, self.known(self.SIGNATURE), "whsec_AAAA") is False
        assert verify(self.BODY, self.known(self.SIGNATURE), None) is False


class TestVerifyV1:
    @pytest.mark.parametrize("header", ["x-zernio-signature", "x-late-signature"])
    def test_valid_signature(self, header):
        assert verify('{"a":1}', v1_headers('{"a":1}', "my-own-secret", header), "my-own-secret") is True

    def test_signature_made_by_zernio(self):
        body = '{"id":"3f0c1c2e-6c4a-4d3e-9b1f-2a7d8e9f0a1b","event":"post.published"}'
        headers = {"x-zernio-signature": "0a8de716ae97ae10f0d19ddfba9d4addf03441b28204298e5d17a5a43f577613"}
        assert verify(body, headers, "my-own-secret") is True

    def test_whsec_secret_is_text(self):
        assert verify('{"a":1}', v1_headers('{"a":1}'), SECRET) is True

    def test_mismatches(self):
        assert verify('{"a":1}', {"x-zernio-signature": "invalid"}, SECRET) is False
        assert verify('{"a":1}', {"x-zernio-signature": "a" * 64}, SECRET) is False
        assert verify('{"a":2}', v1_headers('{"a":1}'), SECRET) is False
        assert verify('{"a":1}', {}, SECRET) is False
        assert verify('{"a":1}', v1_headers('{"a":1}'), None) is False


class TestReadEvent:
    @pytest.mark.parametrize("event_type,data,fields,expected", EVENTS)
    def test_both_formats(self, event_type, data, fields, expected):
        for payload in (v2_payload(event_type, data), v1_payload(event_type, fields)):
            event = read_event(payload)
            assert event["type"] == event_type
            assert event["id"] == payload["id"]
            assert event["truncated"] is False
            assert {key: event[key] for key in expected} == expected

    def test_account_named_beside_the_resource(self):
        event = read_event(v2_payload("ad.status_changed", {"object": {"id": "x1"}, "accountId": "a1"}))
        assert event["account_id"] == "a1"

    def test_shortened_payload(self):
        event = read_event(v2_payload("post.published", {"object": {"id": "p1", "type": "post"}}, dataTruncated=True))
        assert (event["truncated"], event["object_id"]) == (True, "p1")
        assert read_event(v1_payload("post.published", {"post": V1_POST}, truncated=True))["truncated"] is True


class TestZernioWebhookEndpoint:
    def test_missing_signature_returns_401(self):
        assert post("{}", {}).status_code == 401

    def test_another_secret_returns_400(self):
        assert post("{}", v2_headers("{}", key=b"wrong_secret")).status_code == 400
        assert post("{}", v1_headers("{}", "wrong_secret")).status_code == 400

    @pytest.mark.parametrize("event_type,data,fields,expected", EVENTS)
    def test_handles_both_formats(self, capsys, event_type, data, fields, expected):
        v2_body = json.dumps(v2_payload(event_type, data))
        v1_body = json.dumps(v1_payload(event_type, fields, id=str(uuid.uuid4())))
        for response in (post(v2_body, v2_headers(v2_body)), post(v1_body, v1_headers(v1_body))):
            assert response.status_code == 200
            assert response.json() == {"received": True}
        assert capsys.readouterr().out.splitlines().count(LOGS[event_type]) == 2

    def test_large_and_empty_bodies(self):
        body = json.dumps(v2_payload("message.received", {"object": {"id": "m1", "message": "x" * 200_000}}))
        assert post(body, v2_headers(body)).status_code == 200
        assert post("", {"x-zernio-signature": "x"}).status_code == 400

    def test_raw_bytes_of_non_ascii_text(self):
        body = '{ "id": "evt_1", "type": "comment.received", "apiVersion": 2, "data": { "object": { "id": "a1:p:c", "message": "¡Qué bien! 🎉" } } }'
        assert post(body, v2_headers(body)).status_code == 200

    def test_event_delivered_by_both_webhooks_is_handled_once(self):
        v2_body = json.dumps(v2_payload("post.published", {"object": V2_POST}))
        v1_body = json.dumps(v1_payload("post.published", {"post": V1_POST}))

        assert post(v2_body, v2_headers(v2_body)).json() == {"received": True}
        retry = post(v2_body, v2_headers(v2_body, timestamp=int(time.time()) + 10))
        other_format = post(v1_body, v1_headers(v1_body))

        for response in (retry, other_format):
            assert response.status_code == 200
            assert response.json() == {"received": True, "duplicate": True}

    def test_malformed_json_returns_400(self):
        assert post("not json", v2_headers("not json")).status_code == 400
        assert post("not json", v1_headers("not json")).status_code == 400

    def test_timestamp_is_checked_only_with_a_tolerance(self, monkeypatch):
        def send(event_id: str, timestamp: int) -> int:
            body = json.dumps({**v2_payload("webhook.test", {"object": {"id": "w1"}}), "id": event_id})
            return post(body, v2_headers(body, event_id=event_id, timestamp=timestamp)).status_code

        now = int(time.time())
        assert send("evt_1", now - 3600) == 200

        monkeypatch.setenv("ZERNIO_WEBHOOK_TOLERANCE_SECONDS", "300")
        assert send("evt_2", now - 3600) == 400
        assert send("evt_3", now + 3600) == 400
        assert send("evt_4", now - 60) == 200

    def test_tolerance_is_ignored_for_v1(self, monkeypatch):
        monkeypatch.setenv("ZERNIO_WEBHOOK_TOLERANCE_SECONDS", "300")
        body = json.dumps(v1_payload("webhook.test", {"message": "hi"}))
        assert post(body, v1_headers(body)).status_code == 200

    def test_health(self):
        assert client.get("/health").json() == {"status": "ok"}
