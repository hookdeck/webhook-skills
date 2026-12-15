import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient

from main import app, parse_events, verify_appwrite_webhook

# Synthetic Appwrite webhook signature key (Appwrite generates a random string), used as UTF-8
SECRET = "appwrite_test_signing_key_7f3c9a1e5b2d"
DELIVERY_ID = "5d41402abc4b2a76b9719d911017c592"  # Appwrite delivery ids are md5 hex

# Payloads shaped like Appwrite's User and Row objects
USER = {"$id": "64f0c1d2e3a4b5c6d7e8", "name": "Ada Lovelace", "email": "ada@example.com", "status": True}
ROW = {"$id": "row_1", "$tableId": "orders", "$databaseId": "main", "total": 42}
USER_CREATE_EVENTS = f"users.{USER['$id']}.create,users.*.create,users.{USER['$id']},users.*"
ROW_CREATE_EVENTS = "tablesdb.main.tables.orders.rows.row_1.create,tablesdb.*.tables.*.rows.*.create"


@pytest.fixture(autouse=True)
def secret(monkeypatch):
    monkeypatch.setenv("APPWRITE_WEBHOOK_SECRET", SECRET)
    monkeypatch.delenv("APPWRITE_WEBHOOK_TOLERANCE_SECONDS", raising=False)


@pytest.fixture
def client():
    return TestClient(app)


def now() -> str:
    return str(int(time.time()))


def sign(body: bytes, timestamp: str, delivery_id: str = DELIVERY_ID, key: str = SECRET) -> str:
    """Appwrite signs "<delivery id>.<timestamp>.<raw body>" with HMAC-SHA256 and sends "sha256=<hex>"."""
    signed = f"{delivery_id}.{timestamp}.".encode() + body
    return "sha256=" + hmac.new(key.encode(), signed, hashlib.sha256).hexdigest()


def send(client, body, *, timestamp=None, delivery_id=DELIVERY_ID, signature="auto",
         events=USER_CREATE_EVENTS, content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    timestamp = now() if timestamp is None else timestamp
    headers = {
        "content-type": content_type,
        "x-appwrite-webhook-events": events,
        "x-appwrite-webhook-timestamp": timestamp,
    }
    if delivery_id is not None:
        headers["x-appwrite-webhook-delivery-id"] = delivery_id
    if signature == "auto":
        signature = sign(raw, timestamp, delivery_id or "")
    if signature is not None:
        headers["x-appwrite-webhook-signature-256"] = signature
    return client.post("/webhooks/appwrite", content=raw, headers=headers)


class TestValidEvents:
    def test_user_create(self, client, capsys):
        res = send(client, USER)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert f"User created: {USER['$id']} (ada@example.com)" in capsys.readouterr().out

    def test_tablesdb_row_create(self, client, capsys):
        assert send(client, ROW, events=ROW_CREATE_EVENTS).status_code == 200
        assert "Row created: row_1 in table orders" in capsys.readouterr().out

    def test_legacy_document_create(self, client, capsys):
        doc = {"$id": "doc_1", "$collectionId": "orders"}
        assert send(client, doc, events="databases.*.collections.*.documents.*.create").status_code == 200
        assert "Row created: doc_1 in table orders" in capsys.readouterr().out

    def test_exact_bytes_and_any_content_type(self, client):
        raw = '{\n  "$id": "x",   "name": "café ☃"\n}'.encode()
        assert send(client, raw).status_code == 200
        assert send(client, USER, content_type="text/plain").status_code == 200

    def test_unhandled_event(self, client, capsys):
        assert send(client, {"$id": "t1"}, events="teams.t1.create,teams.*.create").status_code == 200
        assert "Unhandled Appwrite event: teams.t1.create" in capsys.readouterr().out


class TestSignatureRejection:
    def test_missing_headers(self, client):
        assert send(client, USER, signature=None).status_code == 401
        assert send(client, USER, delivery_id=None).status_code == 401
        assert send(client, USER, timestamp="").status_code == 401

    def test_wrong_secret(self, client):
        raw = json.dumps(USER).encode()
        ts = now()
        assert send(client, raw, timestamp=ts, signature=sign(raw, ts, key="another-key")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(USER).encode()
        ts = now()
        assert send(client, raw.replace(b"Ada", b"Eve"), timestamp=ts, signature=sign(raw, ts)).status_code == 401

    def test_other_delivery_id_or_timestamp(self, client):
        raw = json.dumps(USER).encode()
        ts = now()
        signature = sign(raw, ts)
        assert send(client, raw, timestamp=ts, signature=signature, delivery_id="aaaabbbbccccdddd").status_code == 401
        assert send(client, raw, timestamp=str(int(ts) - 1), signature=signature).status_code == 401

    def test_malformed_signatures(self, client):
        raw = json.dumps(USER).encode()
        ts = now()
        good = sign(raw, ts)
        hex_part = good[len("sha256="):]
        for bad in [hex_part, "sha256=" + hex_part.upper(), good[:-1], good + "0", ""]:
            assert send(client, raw, timestamp=ts, signature=bad).status_code == 401

    def test_legacy_sha1_header_alone_is_rejected(self, client):
        raw = json.dumps(USER).encode()
        res = client.post(
            "/webhooks/appwrite",
            content=raw,
            headers={
                "x-appwrite-webhook-delivery-id": DELIVERY_ID,
                "x-appwrite-webhook-timestamp": now(),
                "x-appwrite-webhook-signature": "c29tZWxlZ2FjeXNpZ25hdHVyZQ==",
            },
        )
        assert res.status_code == 401

    @pytest.mark.parametrize("ts", ["1.7e9", "-1700000000", "0x6553f100", "+1700000000"])
    def test_timestamp_must_be_digits(self, client, ts):
        raw = json.dumps(USER).encode()
        assert send(client, raw, timestamp=ts, signature=sign(raw, ts)).status_code == 401

    def test_no_window_by_default(self, client, monkeypatch):
        raw = json.dumps(USER).encode()
        ts = str(int(time.time()) - 86400)
        assert send(client, raw, timestamp=ts, signature=sign(raw, ts)).status_code == 200
        monkeypatch.setenv("APPWRITE_WEBHOOK_TOLERANCE_SECONDS", "0")
        assert send(client, raw, timestamp=ts, signature=sign(raw, ts)).status_code == 200

    @pytest.mark.parametrize("offset", [-301, 301])
    def test_timestamp_outside_configured_window(self, client, monkeypatch, offset):
        monkeypatch.setenv("APPWRITE_WEBHOOK_TOLERANCE_SECONDS", "300")
        raw = json.dumps(USER).encode()
        ts = str(int(time.time()) + offset)
        assert send(client, raw, timestamp=ts, signature=sign(raw, ts)).status_code == 401

    def test_timestamp_within_configured_window(self, client, monkeypatch):
        monkeypatch.setenv("APPWRITE_WEBHOOK_TOLERANCE_SECONDS", "300")
        raw = json.dumps(USER).encode()
        ts = str(int(time.time()) - 240)
        assert send(client, raw, timestamp=ts, signature=sign(raw, ts)).status_code == 200


class TestBodyHandling:
    def test_invalid_json(self, client):
        assert send(client, b"not json").status_code == 400

    @pytest.mark.parametrize("raw", [b"null", b"[1]", b"42"])
    def test_body_must_be_an_object(self, client, raw):
        assert send(client, raw).status_code == 400

    def test_secret_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("APPWRITE_WEBHOOK_SECRET")
        assert send(client, USER).status_code == 500


class TestHelpers:
    def test_verify_function(self):
        body, ts = b'{"$id":"1"}', "1765792800"
        signature = sign(body, ts)
        assert verify_appwrite_webhook(body, DELIVERY_ID, ts, signature, SECRET, now=1765792800) == (True, None)
        assert verify_appwrite_webhook(body, DELIVERY_ID, ts, signature + "\n", SECRET, now=1765792800)[0] is False
        assert verify_appwrite_webhook(body, "a.b", ts, signature, SECRET, now=1765792800)[0] is False
        assert verify_appwrite_webhook(body, DELIVERY_ID, ts, "é" * 71, SECRET, now=1765792800)[0] is False
        # Window only when a tolerance is given
        assert verify_appwrite_webhook(body, DELIVERY_ID, ts, signature, SECRET, 300, now=1765793100) == (True, None)
        assert verify_appwrite_webhook(body, DELIVERY_ID, ts, signature, SECRET, 300, now=1765793101) == (
            False,
            "Timestamp outside the tolerance window",
        )
        assert verify_appwrite_webhook(body, DELIVERY_ID, ts, signature, SECRET, now=1765879200) == (True, None)
        # Non-ASCII digits are not accepted as a timestamp
        assert verify_appwrite_webhook(body, DELIVERY_ID, "１７００", signature, SECRET, tolerance_seconds=0)[0] is False

    def test_parse_events(self):
        assert parse_events("users.1.create,users.*.create") == ["users.1.create", "users.*.create"]
        assert parse_events(None) == []
