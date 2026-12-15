import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, sign_kaufland_request, verify_kaufland_notification

# Synthetic 64-character Seller API secret key and the callback URL registered with Kaufland
SECRET = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0"
CALLBACK_URL = "https://example.com/webhooks/kaufland"
TIMESTAMP = "1432815691"

# Notification bodies from Kaufland's push notification docs
ORDER_NEW = {
    "event_name": "order_new",
    "resource": "/orders/123456789/",
    "id_message": "393b6341da2bbeb7bdb27c579fe4b4eb",
    "storefront": "de",
    "payload": [],
}
ITEM_UNIT_CHANGED = {
    "event_name": "item_unit_changed",
    "resource": "/units/123456789/",
    "id_message": "393b6341da2bbeb7bdb27c579fe4b4eb",
    "storefront": "de",
    "payload": {"id_unit": 123456789, "id_item": 123456, "condition": "new", "amount": 1, "price": 123},
}
BUY_BOX_CHANGED = {
    "event_name": "buy_box_changed",
    "resource": "/buybox?id_product=362524873&condition=new",
    "id_message": "b8f3d2e7a4c9b6f3a8d2c9e1b4a7f6d3",
    "storefront": "de",
    "payload": {"buy_box_change": "won", "id_product": 362524873, "condition": "new"},
}


@pytest.fixture(autouse=True)
def config(monkeypatch):
    monkeypatch.setenv("KAUFLAND_SECRET_KEY", SECRET)
    monkeypatch.setenv("KAUFLAND_CALLBACK_URL", CALLBACK_URL)


@pytest.fixture
def client():
    return TestClient(app)


def sign(body: bytes, url=CALLBACK_URL, timestamp=TIMESTAMP, key=SECRET, method="POST") -> str:
    """hex HMAC-SHA256(key, "POST\\n" + callback URL + "\\n" + body + "\\n" + timestamp)"""
    message = f"{method}\n{url}\n".encode() + body + f"\n{timestamp}".encode()
    return hmac.new(key.encode(), message, hashlib.sha256).hexdigest()


def send(client, body, signature="auto", timestamp=TIMESTAMP, content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if timestamp is not None:
        headers["shop-timestamp"] = timestamp
    if signature == "auto":
        signature = sign(raw, timestamp=timestamp)
    if signature is not None:
        headers["shop-signature"] = signature
    # The test client's URL is http://testserver/...: verification must use KAUFLAND_CALLBACK_URL
    return client.post("/webhooks/kaufland", content=raw, headers=headers)


def test_published_signing_example():
    """Kaufland's published API-signing example (REST API page, 'Signing Requests')."""
    signature = sign_kaufland_request(
        "POST",
        "https://sellerapi.kaufland.com/v2/units/",
        b"",
        1411055926,
        "a7d0cb1da1ddbc86c96ee5fedd341b7d8ebfbb2f5c83cfe0909f4e57f05dd403",
    )
    assert signature == "da0b65f51c0716c1d3fa658b7eaf710583630a762a98c9af8e9b392bd9df2e2a"


class TestSubscriptionCheck:
    def test_echoes_challenge(self, client):
        challenge = "dd4aeae00158dc91de38585805ad7410d79b4237f4928e6e466934284f638430"
        res = client.get("/webhooks/kaufland", params={"mode": "subscribe", "challenge": challenge})
        assert res.status_code == 200
        assert res.text == challenge
        assert res.headers["content-type"].startswith("text/plain")

    @pytest.mark.parametrize(
        "query", ["", "?mode=other&challenge=x", "?mode=subscribe", "?mode=subscribe&challenge=a&challenge=b"]
    )
    def test_rejects_other_requests(self, client, query):
        assert client.get(f"/webhooks/kaufland{query}").status_code == 400


class TestValidNotifications:
    def test_order_new(self, client, capsys):
        res = send(client, ORDER_NEW)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert "order_new: fetch /orders/123456789/ (de)" in capsys.readouterr().out

    def test_payload_events(self, client, capsys):
        assert send(client, ITEM_UNIT_CHANGED).status_code == 200
        assert send(client, BUY_BOX_CHANGED).status_code == 200
        out = capsys.readouterr().out
        assert "item_unit_changed: unit 123456789 amount 1" in out
        assert "buy_box_changed: product 362524873 won" in out

    def test_exact_bytes_and_any_content_type(self, client):
        raw = '{\n  "event_name": "order_new",  "note": "Größe ☃"\n}'.encode()
        assert send(client, raw).status_code == 200
        assert send(client, ORDER_NEW, content_type="text/plain").status_code == 200

    def test_unknown_event(self, client, capsys):
        assert send(client, {"event_name": "category_changed"}).status_code == 200
        assert "Unhandled Kaufland event: category_changed" in capsys.readouterr().out


class TestSignatureRejection:
    def test_missing_headers(self, client):
        assert send(client, ORDER_NEW, signature=None).status_code == 401
        assert send(client, ORDER_NEW, timestamp=None, signature=sign(json.dumps(ORDER_NEW).encode())).status_code == 401

    def test_wrong_secret(self, client):
        raw = json.dumps(ORDER_NEW).encode()
        assert send(client, raw, signature=sign(raw, key="a" * 64)).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(ORDER_NEW).encode()
        assert send(client, raw.replace(b"123456789", b"987654321"), signature=sign(raw)).status_code == 401

    def test_other_timestamp_method_or_url(self, client):
        raw = json.dumps(ORDER_NEW).encode()
        assert send(client, raw, timestamp="1432815692", signature=sign(raw)).status_code == 401
        assert send(client, raw, signature=sign(raw, method="GET")).status_code == 401
        for url in ["http://testserver/webhooks/kaufland", "http://example.com/webhooks/kaufland", CALLBACK_URL + "/"]:
            assert send(client, raw, signature=sign(raw, url=url)).status_code == 401

    def test_malformed_signatures(self, client):
        raw = json.dumps(ORDER_NEW).encode()
        good = sign(raw)
        for bad in [good.upper(), good[:-1], good + "0", "sha256=" + good, ""]:
            assert send(client, raw, signature=bad).status_code == 401

    @pytest.mark.parametrize("ts", ["1.4e9", "-1432815691", "0x5567", ""])
    def test_timestamp_must_be_digits(self, client, ts):
        raw = json.dumps(ORDER_NEW).encode()
        assert send(client, raw, timestamp=ts, signature=sign(raw, timestamp=ts)).status_code == 401


class TestBodyHandling:
    def test_invalid_json(self, client):
        assert send(client, b"not json").status_code == 400

    def test_body_must_be_an_object(self, client):
        assert send(client, b"[1,2]").status_code == 400

    def test_wrong_typed_fields(self, client):
        weird = {"event_name": "item_unit_new", "resource": 7, "payload": {"id_unit": {"x": 1}, "amount": []}}
        assert send(client, weird).status_code == 200

    def test_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("KAUFLAND_SECRET_KEY")
        assert send(client, ORDER_NEW).status_code == 500
        monkeypatch.setenv("KAUFLAND_SECRET_KEY", SECRET)
        monkeypatch.delenv("KAUFLAND_CALLBACK_URL")
        assert send(client, ORDER_NEW).status_code == 500


def test_verify_function_rejects_bad_input():
    good = sign(b"{}")
    assert verify_kaufland_notification(b"{}", good, TIMESTAMP, CALLBACK_URL, SECRET) == (True, None)
    assert verify_kaufland_notification(b"{}", good + "\n", TIMESTAMP, CALLBACK_URL, SECRET)[0] is False
    assert verify_kaufland_notification(b"{}", "é" * 64, TIMESTAMP, CALLBACK_URL, SECRET)[0] is False
    assert verify_kaufland_notification(b"{}", good, "１４３２", CALLBACK_URL, SECRET)[0] is False
