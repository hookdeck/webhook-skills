import base64
import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient

from main import app, parse_auth_header, verify_multisafepay_signature

# Synthetic website API key (MultiSafepay API keys are 40-character strings)
API_KEY = "f0e1d2c3b4a5968778695a4b3c2d1e0f12345678"
TIMESTAMP = "1641218884"

# Payload trimmed from the POST notification example in MultiSafepay's webhook docs
COMPLETED = {
    "amount": 1000,
    "amount_refunded": 0,
    "created": "2022-01-03T15:08:02",
    "currency": "EUR",
    "description": "product description",
    "financial_status": "completed",
    "order_id": "my-order-id",
    "payment_details": {"type": "IDEAL"},
    "status": "completed",
    "transaction_id": "123456789",
}

DOCUMENTED_AUTH = (
    "MTY0MTIxODg4NDowNmNiZjIyNmU3Yzg3M2VmZjk2OTIxZDdmZGUzOTk4ZWI2YmUwZGU3OTE1ZWUxYzFiNTE0OTUxMWZjYTgyZTI2YmIw"
    "YWIyZTZkMGUwYWQ5OTdjYmFiMTUxZTRiYTU2MTU0MThkOGUxMjUyODMwMTcyNjE0M2VkMTE0NjI4N2Y5Mw=="
)


@pytest.fixture(autouse=True)
def api_key(monkeypatch):
    monkeypatch.setenv("MULTISAFEPAY_API_KEY", API_KEY)
    monkeypatch.delenv("MULTISAFEPAY_MAX_AGE_SECONDS", raising=False)


@pytest.fixture
def client():
    return TestClient(app)


def b64(value: str) -> str:
    return base64.b64encode(value.encode()).decode()


def hex_of(body: bytes, key: str = API_KEY, timestamp: str = TIMESTAMP) -> str:
    return hmac.new(key.encode(), timestamp.encode() + b":" + body, hashlib.sha512).hexdigest()


def sign(body: bytes, key: str = API_KEY, timestamp: str = TIMESTAMP) -> str:
    """Auth = base64("<timestamp>:" + hex(HMAC-SHA512(API key, "<timestamp>:<raw body>")))."""
    return b64(f"{timestamp}:{hex_of(body, key, timestamp)}")


def send(client, body, auth="auto", content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if auth == "auto":
        auth = sign(raw)
    if auth is not None:
        headers["auth"] = auth
    url = f"/webhooks/multisafepay?transactionid=my-order-id&timestamp={TIMESTAMP}"
    return client.post(url, content=raw, headers=headers)


class TestValidNotifications:
    def test_completed_is_acknowledged_with_ok(self, client, capsys):
        res = send(client, COMPLETED)
        assert res.status_code == 200
        assert res.text == "OK"
        assert res.headers["content-type"].startswith("text/plain")
        assert "completed: order my-order-id 1000 EUR" in capsys.readouterr().out

    def test_initialized_and_declined(self, client, capsys):
        assert send(client, {**COMPLETED, "status": "initialized"}).text == "OK"
        assert send(client, {**COMPLETED, "status": "declined"}).text == "OK"
        out = capsys.readouterr().out
        assert "initialized: order my-order-id 1000 EUR (waiting for the final status)" in out
        assert "declined: order my-order-id 1000 EUR (not paid)" in out

    def test_documented_auth_header_decodes(self):
        assert parse_auth_header(DOCUMENTED_AUTH) == (
            "1641218884",
            "06cbf226e7c873eff96921d7fde3998eb6be0de7915ee1c1b5149511fca82e26"
            "bb0ab2e6d0e0ad997cbab151e4ba5615418d8e12528301726143ed1146287f93",
        )

    def test_exact_bytes(self, client):
        # MultiSafepay's own example payload has a space after one comma: keep the bytes as they are
        raw = '{"order_id":"my-order-id", "status":"completed","description":"Café ☃"}'.encode()
        assert send(client, raw).text == "OK"

    def test_any_content_type(self, client):
        assert send(client, COMPLETED, content_type="text/plain").text == "OK"

    def test_unhandled_status(self, client, capsys):
        assert send(client, {**COMPLETED, "status": "shipped"}).text == "OK"
        assert "Unhandled MultiSafepay status: shipped (order my-order-id 1000 EUR)" in capsys.readouterr().out


class TestRejected:
    def test_missing_auth_header(self, client):
        # GET notifications are unsigned; POST notifications always carry Auth
        res = send(client, COMPLETED, auth=None)
        assert res.status_code == 401
        assert "OK" not in res.text

    def test_wrong_api_key(self, client):
        raw = json.dumps(COMPLETED).encode()
        assert send(client, raw, auth=sign(raw, key="another-api-key")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(COMPLETED).encode()
        assert send(client, raw.replace(b"1000", b"1"), auth=sign(raw)).status_code == 401

    def test_changed_timestamp(self, client):
        raw = json.dumps(COMPLETED).encode()
        assert send(client, raw, auth=b64(f"1641218885:{hex_of(raw)}")).status_code == 401

    @pytest.mark.parametrize(
        "make_header",
        [
            lambda h, good, raw: "",
            lambda h, good, raw: f"{TIMESTAMP}:{h}",
            lambda h, good, raw: good.rstrip("="),
            lambda h, good, raw: good + "AAAA",
            lambda h, good, raw: good[:4] + "*" + good[5:],
            lambda h, good, raw: "-" + good[1:],
            lambda h, good, raw: b64(f"{TIMESTAMP}:{h.upper()}"),
            lambda h, good, raw: b64(f"{TIMESTAMP}:{h[:-1]}"),
            lambda h, good, raw: b64(f"{TIMESTAMP}:{h}0"),
            lambda h, good, raw: b64(
                f"{TIMESTAMP}:" + hmac.new(API_KEY.encode(), TIMESTAMP.encode() + b":" + raw, hashlib.sha256).hexdigest()
            ),
            lambda h, good, raw: b64(f"{h}:{TIMESTAMP}"),
            lambda h, good, raw: b64(f"{TIMESTAMP}::{h}"),
            lambda h, good, raw: b64(f"-1:{h}"),
            lambda h, good, raw: b64(f"12a:{h}"),
            lambda h, good, raw: b64(f":{h}"),
            lambda h, good, raw: b64(f"{TIMESTAMP} :{h}"),
            lambda h, good, raw: b64(f"{TIMESTAMP}:{h}\n"),
            lambda h, good, raw: base64.b64encode(f"١٢٣:{h}".encode()).decode(),  # non-ASCII digits
            lambda h, good, raw: f"Bearer {good}",
        ],
    )
    def test_malformed_header(self, client, make_header):
        raw = json.dumps(COMPLETED).encode()
        assert send(client, raw, auth=make_header(hex_of(raw), sign(raw), raw)).status_code == 401

    def test_max_age(self, client, monkeypatch):
        monkeypatch.setenv("MULTISAFEPAY_MAX_AGE_SECONDS", "600")
        raw = json.dumps(COMPLETED).encode()
        assert send(client, raw).status_code == 401  # signed in 2022
        fresh = str(int(time.time()))
        assert send(client, raw, auth=sign(raw, timestamp=fresh)).text == "OK"


class TestBodyHandling:
    def test_invalid_json(self, client):
        assert send(client, b"not json").status_code == 400

    @pytest.mark.parametrize("raw", [b"null", b"[1,2]", b"42", b'"text"'])
    def test_non_object_body(self, client, raw):
        assert send(client, raw).status_code == 400

    @pytest.mark.parametrize(
        "body",
        [{"status": 7, "order_id": {}}, {"status": "completed", "amount": [], "currency": None}, {}],
    )
    def test_wrong_typed_fields(self, client, body):
        assert send(client, body).text == "OK"

    def test_unconfigured_api_key(self, client, monkeypatch):
        monkeypatch.delenv("MULTISAFEPAY_API_KEY")
        assert send(client, COMPLETED).status_code == 500


def test_verify_function_max_age():
    body = b'{"status":"completed"}'
    auth = sign(body, timestamp="1000")
    assert verify_multisafepay_signature(body, auth, API_KEY) is True
    assert verify_multisafepay_signature(body, auth, API_KEY, max_age_seconds=600, now=1500) is True
    assert verify_multisafepay_signature(body, auth, API_KEY, max_age_seconds=600, now=1601) is False
    assert verify_multisafepay_signature(body, None, API_KEY) is False
