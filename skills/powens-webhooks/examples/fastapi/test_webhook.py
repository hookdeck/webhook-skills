import base64
import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, signed_path_from_url, verify_powens_signature

# Synthetic hmac_signature auth provider secret_key, and the webhook URL registered in the Powens console
SECRET = "powens_test_hmac_secret_3b7e1f9a2c4d6e8f"
WEBHOOK_URL = "https://example.com/webhooks/powens"
SIGNED_PATH = "/webhooks/powens"
DATE = "2022-06-27T11:08:52.577831Z"

# CONNECTION_SYNCED / ACCOUNTS_FETCHED shape: {user, connection} plus id_webhook_data
CONNECTION_SYNCED = {
    "user": {"id": 42},
    "connection": {
        "id": 1337,
        "id_user": 42,
        "id_connector": 59,
        "accounts": [{"id": 7, "id_connection": 1337, "original_name": "Compte courant", "balance": 1234.56}],
    },
    "id_webhook_data": 987654,
}
ACCOUNT_SYNCED = {"id": 7, "id_connection": 1337, "id_user": 42, "balance": 1234.56, "transactions": [], "id_webhook_data": 987655}


@pytest.fixture(autouse=True)
def config(monkeypatch):
    monkeypatch.setenv("POWENS_WEBHOOK_SECRET", SECRET)
    monkeypatch.setenv("POWENS_WEBHOOK_URL", WEBHOOK_URL)


@pytest.fixture
def client():
    return TestClient(app)


def sign(body: bytes, path=SIGNED_PATH, date=DATE, key=SECRET, method="POST") -> str:
    """base64(HMAC-SHA256(secret, "POST." + path + "." + date + "." + body))"""
    message = f"{method}.{path}.{date}.".encode() + body
    return base64.b64encode(hmac.new(key.encode(), message, hashlib.sha256).digest()).decode()


def send(client, body, signature="auto", date=DATE, content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if date is not None:
        headers["bi-signature-date"] = date
    if signature == "auto":
        signature = sign(raw)
    if signature is not None:
        headers["bi-signature"] = signature
    return client.post("/webhooks/powens", content=raw, headers=headers)


class TestValidWebhooks:
    def test_connection_synced(self, client, capsys):
        res = send(client, CONNECTION_SYNCED)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        out = capsys.readouterr().out
        assert "Powens webhook data 987654" in out
        assert "Connection 1337 of user 42: 1 account(s) (CONNECTION_SYNCED / ACCOUNTS_FETCHED)" in out

    def test_account_synced(self, client, capsys):
        assert send(client, ACCOUNT_SYNCED).status_code == 200
        assert "Bank account 7 of connection 1337 (ACCOUNT_* event)" in capsys.readouterr().out

    def test_exact_bytes_and_any_content_type(self, client):
        raw = '{"id": 1, "state": "done",\n "name": "Société Générale ☃"}'.encode()
        assert send(client, raw).status_code == 200
        assert send(client, ACCOUNT_SYNCED, content_type="text/plain").status_code == 200

    def test_path_comes_from_configuration(self, client, monkeypatch):
        # Behind Hookdeck the registered URL is the source URL; the request reaches /webhooks/powens
        monkeypatch.setenv("POWENS_WEBHOOK_URL", "https://hkdk.events/abc123xyz")
        raw = json.dumps(ACCOUNT_SYNCED).encode()
        assert send(client, raw, signature=sign(raw, path="/abc123xyz")).status_code == 200
        assert send(client, raw).status_code == 401

    def test_query_string_is_not_signed(self, client, monkeypatch):
        monkeypatch.setenv("POWENS_WEBHOOK_URL", WEBHOOK_URL + "?tenant=1")
        assert send(client, ACCOUNT_SYNCED).status_code == 200

    @pytest.mark.parametrize("date", ["2022-06-27T11:08:52Z", "2022-06-27T11:08:52.577831+00:00"])
    def test_date_variants(self, client, date):
        raw = json.dumps(ACCOUNT_SYNCED).encode()
        assert send(client, raw, date=date, signature=sign(raw, date=date)).status_code == 200


class TestSignatureRejection:
    def test_missing_headers(self, client):
        assert send(client, CONNECTION_SYNCED, signature=None).status_code == 401
        raw = json.dumps(CONNECTION_SYNCED).encode()
        assert send(client, raw, date=None, signature=sign(raw)).status_code == 401

    def test_wrong_secret(self, client):
        raw = json.dumps(CONNECTION_SYNCED).encode()
        assert send(client, raw, signature=sign(raw, key="another-secret")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(CONNECTION_SYNCED).encode()
        assert send(client, raw.replace(b"1234.56", b"9234.56"), signature=sign(raw)).status_code == 401

    def test_other_date_method_or_path(self, client):
        raw = json.dumps(CONNECTION_SYNCED).encode()
        assert send(client, raw, date="2022-06-27T11:08:52.577832Z", signature=sign(raw)).status_code == 401
        assert send(client, raw, signature=sign(raw, method="GET")).status_code == 401
        for path in ["/webhooks/powens/", "/", WEBHOOK_URL, "/webhooks/powens?tenant=1"]:
            assert send(client, raw, signature=sign(raw, path=path)).status_code == 401

    def test_malformed_signatures(self, client):
        raw = json.dumps(CONNECTION_SYNCED).encode()
        good = sign(raw)
        hex_digest = hmac.new(SECRET.encode(), f"POST.{SIGNED_PATH}.{DATE}.".encode() + raw, hashlib.sha256).hexdigest()
        for bad in [hex_digest, good[:-1], good + "x", "sha256=" + good, good.rstrip("="), ""]:
            assert send(client, raw, signature=bad).status_code == 401

    @pytest.mark.parametrize("date", ["1656328132", "Mon, 27 Jun 2022 11:08:52 GMT", "2022-06-27T11:08:52.577831Z.extra"])
    def test_malformed_dates(self, client, date):
        raw = json.dumps(CONNECTION_SYNCED).encode()
        assert send(client, raw, date=date, signature=sign(raw, date=date)).status_code == 401


class TestBodyHandling:
    def test_invalid_json(self, client):
        assert send(client, b"not json").status_code == 400

    def test_body_must_be_an_object(self, client):
        assert send(client, b"[1,2]").status_code == 400

    def test_wrong_typed_fields(self, client):
        weird = {"user": {"id": [1]}, "connection": {"id": {"x": 1}, "accounts": "none"}}
        assert send(client, weird).status_code == 200

    def test_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("POWENS_WEBHOOK_SECRET")
        assert send(client, ACCOUNT_SYNCED).status_code == 500
        monkeypatch.setenv("POWENS_WEBHOOK_SECRET", SECRET)
        monkeypatch.setenv("POWENS_WEBHOOK_URL", "not a url")
        assert send(client, ACCOUNT_SYNCED).status_code == 500


class TestHelpers:
    def test_docs_example_shape(self):
        # BASE_64(HMAC_SHA256('POST./v1/webhook-listener.2022-06-27T11:08:52.577831Z.{"id": 1, ...}', secret_key))
        body = b'{"id": 1, "state": "done"}'
        message = b'POST./v1/webhook-listener.2022-06-27T11:08:52.577831Z.{"id": 1, "state": "done"}'
        signature = base64.b64encode(hmac.new(SECRET.encode(), message, hashlib.sha256).digest()).decode()
        assert verify_powens_signature(body, signature, DATE, "/v1/webhook-listener", SECRET) == (True, None)
        assert verify_powens_signature(body, signature + "\n", DATE, "/v1/webhook-listener", SECRET)[0] is False
        assert verify_powens_signature(body, "é" * 44, DATE, "/v1/webhook-listener", SECRET)[0] is False

    def test_signed_path_from_url(self):
        assert signed_path_from_url("https://example.com/v1/webhook-listener?x=1") == "/v1/webhook-listener"
        assert signed_path_from_url("https://example.com") == "/"
        assert signed_path_from_url("not a url") is None
        assert signed_path_from_url(None) is None
