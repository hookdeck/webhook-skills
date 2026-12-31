import base64
import hashlib
import hmac
import json
import os
import time
import uuid

import pytest
from fastapi.testclient import TestClient

# Zumpo secrets look like whsec_ + base64. The native HMAC is keyed with the WHOLE
# string (prefix included, UTF-8 bytes); only the Standard Webhooks signature
# base64-decodes the part after whsec_.
SECRET = "whsec_" + base64.b64encode(b"zumpo-test-signing-key-32-bytes!").decode()
os.environ["ZUMPO_WEBHOOK_SECRET"] = SECRET

from main import app, processed_events  # noqa: E402

client = TestClient(app)


def sign_zumpo(raw_body: str, timestamp, secret: str = SECRET) -> str:
    """Native Zumpo signature: lowercase hex HMAC-SHA256(secret, f"{timestamp}.{raw_body}")."""
    return hmac.new(secret.encode("utf-8"), f"{timestamp}.{raw_body}".encode("utf-8"), hashlib.sha256).hexdigest()


def sign_standard_webhooks(raw_body: str, msg_id: str, timestamp: int, secret: str = SECRET) -> str:
    """Standard Webhooks signature (per the spec): v1,base64(HMAC(b64decode(secret sans whsec_), id.ts.body))."""
    key = base64.b64decode(secret[len("whsec_"):])
    digest = hmac.new(key, f"{msg_id}.{timestamp}.{raw_body}".encode("utf-8"), hashlib.sha256).digest()
    return "v1," + base64.b64encode(digest).decode()


def now() -> int:
    return int(time.time())


def make_event(event_type: str, data=None, **extra) -> dict:
    return {
        "id": f"evt_{uuid.uuid4()}",
        "type": event_type,
        "createdAt": "2026-12-11T09:58:00.000Z",
        "data": data or {},
        **extra,
    }


def headers_for(raw_body: str, event_id: str, timestamp=None, secret: str = SECRET) -> dict:
    ts = now() if timestamp is None else timestamp
    return {
        "Content-Type": "application/json",
        "User-Agent": "zumpo-webhooks/0",
        "x-zumpo-signature": sign_zumpo(raw_body, ts, secret),
        "x-zumpo-timestamp": str(ts),
        "x-zumpo-event-id": event_id,
    }


def send(raw_body: str, headers: dict):
    return client.post("/webhooks/zumpo", content=raw_body, headers=headers)


@pytest.fixture(autouse=True)
def clear_processed():
    processed_events.clear()


@pytest.mark.parametrize("event_type,data", [
    ("webhook.test", {}),
    ("post.scheduled", {"postId": "post_1", "targetIds": ["t1"], "scheduledFor": "2027-01-01T09:00:00Z"}),
    ("post.published", {"postId": "post_1", "status": "published"}),
    ("post.partial", {"postId": "post_1", "status": "partial"}),
    ("post.failed", {"postId": "post_1", "status": "failed"}),
    ("post.platform.published", {"postId": "post_1", "platform": "instagram", "platformPostId": "1789"}),
    ("post.platform.failed", {"postId": "post_1", "platform": "tiktok", "errorCode": "media_rejected"}),
    ("comment.received", {"platform": "facebook", "senderDisplayName": "Ada", "text": "Nice!", "isOwnAccount": False}),
    ("message.received", {"platform": "instagram", "text": "hello"}),
    ("account.connected", {"platform": "linkedin", "username": "acme"}),
    ("account.disconnected", {"disconnectionType": "unintentional", "reason": "token expired"}),
    ("lead.received", {}),  # unhandled types are still acknowledged
])
def test_accepts_correctly_signed_events(event_type, data):
    event = make_event(event_type, data)
    body = json.dumps(event)
    response = send(body, headers_for(body, event["id"]))
    assert response.status_code == 200
    assert response.json() == {"received": True}


def test_accepts_test_and_truncated_flags():
    event = make_event("post.published", {"postId": "post_x"}, test=True, truncated=True)
    body = json.dumps(event)
    assert send(body, headers_for(body, event["id"])).status_code == 200


def test_acknowledges_own_comment():
    event = make_event("comment.received", {"platformCommentId": "c1", "isOwnAccount": True})
    body = json.dumps(event)
    assert send(body, headers_for(body, event["id"])).status_code == 200


@pytest.mark.parametrize("header", ["x-zumpo-signature", "x-zumpo-timestamp"])
def test_missing_header_returns_400(header):
    event = make_event("post.published")
    body = json.dumps(event)
    headers = headers_for(body, event["id"])
    del headers[header]
    response = send(body, headers)
    assert response.status_code == 400
    assert response.json() == {"detail": "Invalid signature"}


def test_malformed_timestamp_returns_400():
    event = make_event("post.published")
    body = json.dumps(event)
    headers = {
        **headers_for(body, event["id"]),
        "x-zumpo-timestamp": "not-a-number",
        "x-zumpo-signature": sign_zumpo(body, "not-a-number"),
    }
    assert send(body, headers).status_code == 400


@pytest.mark.parametrize("bad", ["invalid", "ab", "UPPER"])
def test_signature_shape_is_checked(bad):
    event = make_event("post.published")
    body = json.dumps(event)
    signature = sign_zumpo(body, now()).upper() if bad == "UPPER" else bad
    headers = {**headers_for(body, event["id"]), "x-zumpo-signature": signature}
    assert send(body, headers).status_code == 400


def test_wrong_secret_returns_400():
    event = make_event("post.published")
    body = json.dumps(event)
    assert send(body, headers_for(body, event["id"], secret="whsec_d3Jvbmc=")).status_code == 400


def test_key_is_whole_whsec_string_not_stripped_or_decoded():
    event = make_event("post.published")
    body = json.dumps(event)
    ts = now()
    bare = SECRET[len("whsec_"):]
    message = f"{ts}.{body}".encode()
    stripped = hmac.new(bare.encode(), message, hashlib.sha256).hexdigest()
    decoded = hmac.new(base64.b64decode(bare), message, hashlib.sha256).hexdigest()
    for signature in (stripped, decoded):
        headers = {**headers_for(body, event["id"], timestamp=ts), "x-zumpo-signature": signature}
        assert send(body, headers).status_code == 400


def test_altered_body_returns_400():
    event = make_event("post.published", {"postId": "post_1"})
    body = json.dumps(event)
    headers = headers_for(body, event["id"])
    assert send(body.replace("post_1", "post_2"), headers).status_code == 400


@pytest.mark.parametrize("offset", [-360, 360])
def test_timestamp_outside_window_in_either_direction_returns_400(offset):
    event = make_event("post.published")
    body = json.dumps(event)
    assert send(body, headers_for(body, event["id"], timestamp=now() + offset)).status_code == 400


@pytest.mark.parametrize("offset", [-240, 240])
def test_timestamp_inside_window_is_accepted(offset):
    event = make_event("post.published")
    body = json.dumps(event)
    assert send(body, headers_for(body, event["id"], timestamp=now() + offset)).status_code == 200


def test_signed_malformed_json_returns_400():
    body = "not json"
    assert send(body, headers_for(body, "evt_1")).status_code == 400


def test_bogus_standard_webhooks_header_does_not_fail_valid_native_signature():
    event = make_event("post.published")
    body = json.dumps(event)
    ts = now()
    headers = {
        **headers_for(body, event["id"], timestamp=ts),
        "webhook-id": event["id"],
        "webhook-timestamp": str(ts),
        "webhook-signature": "v1,AAAA",
    }
    assert send(body, headers).status_code == 200


def test_no_fallback_to_standard_webhooks_headers():
    event = make_event("post.published")
    body = json.dumps(event)
    ts = now()
    headers = {
        "Content-Type": "application/json",
        "webhook-id": event["id"],
        "webhook-timestamp": str(ts),
        "webhook-signature": sign_standard_webhooks(body, event["id"], ts),
    }
    assert send(body, headers).status_code == 400


def test_redelivery_is_deduplicated():
    event = make_event("post.published")
    body = json.dumps(event)
    assert send(body, headers_for(body, event["id"])).json() == {"received": True}
    # A redelivery carries the same body and event id with a fresh signature timestamp
    second = send(body, headers_for(body, event["id"], timestamp=now() + 1))
    assert second.status_code == 200
    assert second.json() == {"received": True, "duplicate": True}


def test_missing_secret_returns_500(monkeypatch):
    monkeypatch.delenv("ZUMPO_WEBHOOK_SECRET")
    event = make_event("post.published")
    body = json.dumps(event)
    assert send(body, headers_for(body, event["id"])).status_code == 500


def test_health():
    assert client.get("/health").json() == {"status": "ok"}
