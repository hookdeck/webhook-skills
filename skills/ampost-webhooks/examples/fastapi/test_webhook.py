import base64
import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient

# Ampost secrets look like whsec_...; the whole string is the HMAC key
SECRET = "whsec_test_secret_key_123"


@pytest.fixture(autouse=True)
def env(monkeypatch):
    monkeypatch.setenv("AMPOST_WEBHOOK_SECRET", SECRET)
    monkeypatch.delenv("AMPOST_WEBHOOK_TOLERANCE_SECONDS", raising=False)


from main import app  # noqa: E402

client = TestClient(app)


def now_ts() -> str:
    return str(int(time.time()))


def digest(body: bytes, timestamp: str, secret: str = SECRET) -> str:
    signed = b"".join([timestamp.encode("latin-1"), b".", body])
    return hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()


def send(body: bytes, timestamp: str | None = None, signature="auto", content_type="application/json"):
    timestamp = timestamp or now_ts()
    headers = {"Content-Type": content_type, "Ampost-Timestamp": timestamp}
    if signature == "auto":
        signature = f"sha256={digest(body, timestamp)}"
    if signature is not None:
        headers["Ampost-Signature"] = signature
    return client.post("/webhooks/ampost", content=body, headers=headers)


def j(obj) -> bytes:
    return json.dumps(obj).encode()


# Payloads follow Ampost's documented envelope { id, type, createdAt, data } and examples
PUBLISHED = b'{"id": "2c8e4a6f-1b3d-4f5a-9e7c-8d2b4f6a1c35", "type": "post.published", "createdAt": "2026-10-08T15:00:00.000Z", "data": {"post": {"id": "7f1c2a9e-4b1d-4c55-9a0e-2f6d8b3c1a10", "status": "published", "platforms": ["instagram", "facebook"], "text": "Launch day: Ampost publishes everywhere from one API.", "metadata": {"campaignId": "launch-2026"}}}}'
PLATFORM_FAILED = b'{"id": "5d1f3b7a-9c2e-4a6d-8b4f-1e3c5a7d9b26", "type": "post.platform.failed", "createdAt": "2026-10-08T15:00:05.000Z", "data": {"post": {"id": "7f1c2a9e-4b1d-4c55-9a0e-2f6d8b3c1a10", "status": "partial", "platforms": ["instagram", "facebook"], "text": "Launch day: Ampost publishes everywhere from one API.", "metadata": {"campaignId": "launch-2026"}}, "platformPost": {"platform": "facebook", "status": "failed", "publishedUrl": null, "error": {"code": "PLATFORM_ERROR", "message": "Facebook could not publish the post", "retryable": true, "platformCode": null, "platformSubcode": null}}}}'
DISCONNECTED = b'{"id": "4a9e2c7b-3d1f-4b8a-9c6e-1f5d3b7a9e28", "type": "account.disconnected", "createdAt": "2026-10-06T12:20:00.000Z", "data": {"account": {"id": "c41d8e2f-6a3b-4f9c-b1e5-7d2a9c4e6f80", "platform": "instagram", "platformSetId": "0b6e4d2a-9c3f-4e1b-8a7d-5f2c1e9b3d40", "platformAccountId": "17841400000000000", "username": "ampost.io", "status": "revoked", "tokenHealth": "inactive", "health": {"canPost": false, "needsReconnect": true, "issues": [{"code": "ACCOUNT_REVOKED", "severity": "error", "message": "The account is disconnected. Reconnect it with accounts_connect and its accountId."}]}}}}'
NEEDS_RECONNECT = b'{"id": "8b3d5f7a-2c4e-4b6d-9f1a-3e5c7a9b1d42", "type": "account.needs_reconnect", "createdAt": "2026-10-06T12:25:00.000Z", "data": {"account": {"id": "c41d8e2f-6a3b-4f9c-b1e5-7d2a9c4e6f80", "platform": "instagram", "platformSetId": "0b6e4d2a-9c3f-4e1b-8a7d-5f2c1e9b3d40", "platformAccountId": "17841400000000000", "username": "ampost.io", "status": "expiring", "tokenHealth": "inactive", "health": {"canPost": false, "needsReconnect": true, "issues": [{"code": "ACCOUNT_REVOKED", "severity": "error", "message": "The account is disconnected. Reconnect it with accounts_connect and its accountId."}]}}}}'
TEST_EVENT = b'{"id": "2c8e4a6f-1b3d-4f5a-9e7c-8d2b4f6a1c36", "type": "webhook.test", "createdAt": "2026-10-08T15:00:00.000Z", "data": {}}'


@pytest.mark.parametrize("body", [PLATFORM_FAILED, PUBLISHED, DISCONNECTED, NEEDS_RECONNECT, TEST_EVENT])
def test_accepts_signed_events(body):
    res = send(body)
    assert res.status_code == 200
    assert res.json() == {"received": True}


def test_logs_unhandled_events(capsys):
    res = send(j({"id": "evt", "type": "something.new", "data": {}}))
    assert res.status_code == 200
    assert "Unhandled event: something.new" in capsys.readouterr().out


def test_accepts_bare_digest():
    ts = now_ts()
    assert send(PUBLISHED, ts, digest(PUBLISHED, ts)).status_code == 200


def test_accepts_uppercase_hex():
    ts = now_ts()
    assert send(PUBLISHED, ts, f"sha256={digest(PUBLISHED, ts).upper()}").status_code == 200


def test_verifies_exact_bytes_for_any_content_type():
    body = json.dumps({"type": "post.published", "data": {"post": {"id": "p1", "text": "héllo 🎉"}}}, ensure_ascii=False).encode()
    assert send(body, content_type="text/plain").status_code == 200


def test_whole_whsec_secret_is_the_key():
    ts = now_ts()
    stripped = SECRET[len("whsec_"):]
    decoded = base64.b64decode(stripped + "=" * (-len(stripped) % 4)).decode("latin-1")
    assert send(PUBLISHED, ts, f"sha256={digest(PUBLISHED, ts, stripped)}").status_code == 401
    assert send(PUBLISHED, ts, f"sha256={digest(PUBLISHED, ts, decoded)}").status_code == 401


def test_rejects_missing_signature():
    assert send(PUBLISHED, signature=None).status_code == 401


def test_rejects_empty_signature():
    assert send(PUBLISHED, signature="").status_code == 401


def test_rejects_missing_timestamp():
    res = client.post(
        "/webhooks/ampost",
        content=PUBLISHED,
        headers={"Content-Type": "application/json", "Ampost-Signature": f"sha256={digest(PUBLISHED, now_ts())}"},
    )
    assert res.status_code == 401


@pytest.mark.parametrize("signature", ["sha256=abc123", "sha256=" + "z" * 64, "sha256=" + "a" * 66, "sha256="])
def test_rejects_malformed_signature(signature):
    assert send(PUBLISHED, signature=signature).status_code == 401


def test_rejects_trailing_newline_in_digest():
    ts = now_ts()
    assert send(PUBLISHED, ts, f"sha256={digest(PUBLISHED, ts)}\n").status_code == 401


def test_rejects_wrong_secret():
    ts = now_ts()
    assert send(PUBLISHED, ts, f"sha256={digest(PUBLISHED, ts, 'whsec_other')}").status_code == 401


def test_rejects_tampered_body():
    ts = now_ts()
    headers = {
        "Content-Type": "application/json",
        "Ampost-Timestamp": ts,
        "Ampost-Signature": f"sha256={digest(PUBLISHED, ts)}",
    }
    res = client.post("/webhooks/ampost", content=PUBLISHED.replace(b"instagram", b"tiktok"), headers=headers)
    assert res.status_code == 401


def test_rejects_timestamp_that_was_not_signed():
    ts = now_ts()
    assert send(PUBLISHED, str(int(ts) + 1), f"sha256={digest(PUBLISHED, ts)}").status_code == 401


def test_returns_400_for_signed_non_json():
    assert send(b"not json").status_code == 400


class TestTimestampTolerance:
    old_ts = str(int(time.time()) - 3600)

    def test_old_timestamps_accepted_by_default(self):
        assert send(PUBLISHED, self.old_ts).status_code == 200

    def test_old_timestamps_rejected_when_tolerance_set(self, monkeypatch):
        monkeypatch.setenv("AMPOST_WEBHOOK_TOLERANCE_SECONDS", "300")
        assert send(PUBLISHED, self.old_ts).status_code == 401

    def test_fresh_timestamps_accepted_when_tolerance_set(self, monkeypatch):
        monkeypatch.setenv("AMPOST_WEBHOOK_TOLERANCE_SECONDS", "300")
        assert send(PUBLISHED).status_code == 200

    def test_zero_means_off(self, monkeypatch):
        monkeypatch.setenv("AMPOST_WEBHOOK_TOLERANCE_SECONDS", "0")
        assert send(PUBLISHED, self.old_ts).status_code == 200
