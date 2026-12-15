import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, verify_ghost_signature

# Synthetic secret: Ghost uses whatever string you enter as the webhook's secret
SECRET = "test_ghost_webhook_secret"
TIMESTAMP = "1734300000000"

# Payloads shaped like Ghost's serialised resources ({<resource>: {current, previous}})
POST_PUBLISHED = {
    "event": "post.published",  # Ghost 6.45+ adds this; older versions omit it
    "post": {
        "current": {
            "id": "6761f0a2c1d4e5f6a7b8c9d0",
            "title": "Hello world",
            "status": "published",
            "url": "https://blog.example.com/hello-world/",
        },
        "previous": {"status": "draft"},
    },
}
MEMBER_ADDED = {
    "event": "member.added",
    "member": {"current": {"id": "6761f0a2c1d4e5f6a7b8c9d1", "email": "jamie@example.com", "status": "free"}, "previous": {}},
}
MEMBER_DELETED = {
    "event": "member.deleted",
    "member": {"current": {}, "previous": {"id": "6761f0a2c1d4e5f6a7b8c9d1", "email": "jamie@example.com"}},
}


@pytest.fixture(autouse=True)
def secret(monkeypatch):
    monkeypatch.setenv("GHOST_WEBHOOK_SECRET", SECRET)


@pytest.fixture
def client():
    return TestClient(app)


def hex_digest(content: bytes, key: str = SECRET) -> str:
    return hmac.new(key.encode(), content, hashlib.sha256).hexdigest()


def sign(body: bytes, key: str = SECRET, timestamp: str = TIMESTAMP) -> str:
    """Ghost signs body + timestamp (appended directly): "sha256=<hex>, t=<ms>"."""
    return f"sha256={hex_digest(body + timestamp.encode(), key)}, t={timestamp}"


def send(client, body, signature="auto", content_type="application/json", query=""):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = sign(raw)
    if signature is not None:
        headers["x-ghost-signature"] = signature
    return client.post(f"/webhooks/ghost{query}", content=raw, headers=headers)


def without_event(body: dict) -> dict:
    return {key: value for key, value in body.items() if key != "event"}


class TestValidEvents:
    def test_post_published(self, client, capsys):
        res = send(client, POST_PUBLISHED)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert 'post.published: "Hello world" https://blog.example.com/hello-world/' in capsys.readouterr().out

    def test_member_added_and_deleted(self, client, capsys):
        assert send(client, MEMBER_ADDED).status_code == 200
        assert send(client, MEMBER_DELETED).status_code == 200
        out = capsys.readouterr().out
        assert "member.added: jamie@example.com (free)" in out
        assert "member.deleted: jamie@example.com" in out

    def test_event_from_query_for_older_ghost(self, client, capsys):
        res = send(client, without_event(POST_PUBLISHED), query="?event=post.published")
        assert res.status_code == 200
        assert 'post.published: "Hello world"' in capsys.readouterr().out

    def test_signed_body_event_wins_over_query(self, client, capsys):
        assert send(client, MEMBER_ADDED, query="?event=member.deleted").status_code == 200
        assert "member.added: jamie@example.com (free)" in capsys.readouterr().out

    def test_no_event_name(self, client, capsys):
        assert send(client, without_event(MEMBER_ADDED)).status_code == 200
        assert "Ghost webhook without an event name (resource: member)" in capsys.readouterr().out

    def test_site_changed(self, client, capsys):
        assert send(client, {"event": "site.changed"}).status_code == 200
        assert send(client, b"{}", query="?event=site.changed").status_code == 200
        assert "site.changed: rebuild the site" in capsys.readouterr().out

    def test_exact_bytes(self, client):
        raw = '{\n  "event": "post.added",  "post": {"current": {"title": "Café ☃"}}\n}'.encode()
        assert send(client, raw).status_code == 200

    def test_any_content_type(self, client):
        assert send(client, POST_PUBLISHED, content_type="text/plain").status_code == 200

    def test_unhandled_event(self, client, capsys):
        assert send(client, {"event": "tag.added", "tag": {"current": {}, "previous": {}}}).status_code == 200
        assert "Unhandled Ghost event: tag.added" in capsys.readouterr().out


class TestRejected:
    def test_missing_signature(self, client):
        # A webhook without a secret sends no header at all
        assert send(client, POST_PUBLISHED, signature=None).status_code == 401

    def test_wrong_secret(self, client):
        raw = json.dumps(POST_PUBLISHED).encode()
        assert send(client, raw, signature=sign(raw, key="another-secret")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(POST_PUBLISHED).encode()
        assert send(client, raw.replace(b"Hello", b"Goodbye"), signature=sign(raw)).status_code == 401

    def test_changed_timestamp(self, client):
        raw = json.dumps(POST_PUBLISHED).encode()
        hex_part = sign(raw)[7:71]
        assert send(client, raw, signature=f"sha256={hex_part}, t=1734300000001").status_code == 401

    def test_body_only_or_separator(self, client):
        raw = json.dumps(POST_PUBLISHED).encode()
        body_only = hex_digest(raw)
        dotted = hex_digest(raw + b"." + TIMESTAMP.encode())
        assert send(client, raw, signature=f"sha256={body_only}, t={TIMESTAMP}").status_code == 401
        assert send(client, raw, signature=f"sha256={dotted}, t={TIMESTAMP}").status_code == 401

    @pytest.mark.parametrize(
        "make_header",
        [
            lambda h, good: "",
            lambda h, good: h,
            lambda h, good: f"sha256={h}",
            lambda h, good: f"sha256={h},t={TIMESTAMP}",
            lambda h, good: f"t={TIMESTAMP}, sha256={h}",
            lambda h, good: f"sha256={h.upper()}, t={TIMESTAMP}",
            lambda h, good: f"sha256={h[:-1]}, t={TIMESTAMP}",
            lambda h, good: f"sha256={h}0, t={TIMESTAMP}",
            lambda h, good: f"sha256={h}, t=-1",
            lambda h, good: f"sha256={h}, t=12a",
            lambda h, good: f"sha256={h}, t=",
            lambda h, good: f"sha1={h}, t={TIMESTAMP}",
            lambda h, good: f"{good}, t={TIMESTAMP}",
        ],
    )
    def test_malformed_header(self, client, make_header):
        raw = json.dumps(POST_PUBLISHED).encode()
        good = sign(raw)
        assert send(client, raw, signature=make_header(good[7:71], good)).status_code == 401


class TestBodyHandling:
    def test_invalid_json(self, client):
        assert send(client, b"not json").status_code == 400

    @pytest.mark.parametrize("raw", [b"null", b"[1,2]", b"42", b'"text"'])
    def test_non_object_body(self, client, raw):
        assert send(client, raw).status_code == 400

    @pytest.mark.parametrize(
        "body",
        [
            {"event": "post.published", "post": {"current": {"title": 7, "url": None}}},
            {"event": "member.added", "member": "x"},
            {"event": 42, "post": []},
            {"event": "not an event!"},
        ],
    )
    def test_wrong_typed_fields(self, client, body):
        assert send(client, body).status_code == 200

    def test_unconfigured_secret(self, client, monkeypatch):
        monkeypatch.delenv("GHOST_WEBHOOK_SECRET")
        assert send(client, POST_PUBLISHED).status_code == 500


def test_verify_function():
    body = b'{"post":{}}'
    assert verify_ghost_signature(body, sign(body), SECRET) is True
    assert verify_ghost_signature(body, None, SECRET) is False
    assert verify_ghost_signature(body, sign(body) + "\n", SECRET) is False
    # Non-ASCII digits are not digits here
    assert verify_ghost_signature(body, f"sha256={hex_digest(body + TIMESTAMP.encode())}, t=١٢٣", SECRET) is False
