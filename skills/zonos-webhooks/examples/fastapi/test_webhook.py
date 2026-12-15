import base64
import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, verify_zonos_signature

# Synthetic secret: Zonos returns the real one once, when the webhook is created
SECRET = "test_zonos_webhook_secret"
TIMESTAMP = "1723399999123"

# Payloads based on the examples in Zonos's webhook event types guide
ORDER = {
    "id": "order_8f2c1a",
    "mode": "LIVE",
    "type": "CHECKOUT",
    "accountOrderNumber": "1001",
    "status": "OPEN",
    "zonosOrderId": "100001",
    "orderId": "1234-100001",
    "orderStatus": "IGLOBAL_ORDER_IN_PROCESS",
    "currencyCode": "USD",
    "createdAt": 1721751537.104,
}
SHIPMENT_CREATED = {
    "id": "shipment_4d1e",
    "createdAt": 1758753664.363,
    "tracking": {"id": "tracking_1", "number": "1Z999AA10123456784", "url": "https://example.com/track"},
    "eventType": "SHIPMENT_CREATED",
}
RETURN_CREATED = {"eventType": "ORDER_RETURN_CREATED", "orderReturnId": "order_return_77"}


@pytest.fixture(autouse=True)
def secret(monkeypatch):
    monkeypatch.setenv("ZONOS_WEBHOOK_SECRET", SECRET)


@pytest.fixture
def client():
    return TestClient(app)


def hmac_of(body: bytes, key: str = SECRET) -> str:
    return base64.b64encode(hmac.new(key.encode(), body, hashlib.sha256).digest()).decode()


def sign(body: bytes, key: str = SECRET, timestamp: str = TIMESTAMP, space: bool = False) -> str:
    """Zonos signs only the raw body: "timestamp=<ms>,hmac=" + base64(HMAC-SHA256(secret, body))."""
    return f"timestamp={timestamp},{' ' if space else ''}hmac={hmac_of(body, key)}"


def send(client, body, signature="auto", content_type="application/json", query=""):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = sign(raw)
    if signature is not None:
        headers["zonos-signature"] = signature
    return client.post(f"/webhooks/zonos{query}", content=raw, headers=headers)


class TestValidEvents:
    def test_order_created_by_query(self, client, capsys):
        res = send(client, ORDER, query="?type=ORDER_CREATED")
        assert res.status_code == 200
        assert res.json() == {"received": True}
        assert "ORDER_CREATED: order order_8f2c1a #1001 (OPEN)" in capsys.readouterr().out

    def test_order_status_changed(self, client, capsys):
        body = {**ORDER, "status": "COMPLETED", "orderStatus": "VENDOR_END_OF_DAY_COMPLETE"}
        assert send(client, body, query="?type=ORDER_STATUS_CHANGED").status_code == 200
        assert "ORDER_STATUS_CHANGED: order order_8f2c1a #1001 (COMPLETED)" in capsys.readouterr().out

    def test_signed_event_type(self, client, capsys):
        assert send(client, SHIPMENT_CREATED).status_code == 200
        assert send(client, RETURN_CREATED, query="?type=ORDER_CREATED").status_code == 200
        out = capsys.readouterr().out
        assert "SHIPMENT_CREATED: shipment shipment_4d1e tracking 1Z999AA10123456784" in out
        assert "ORDER_RETURN_CREATED: return order_return_77" in out

    def test_order_without_type(self, client, capsys):
        assert send(client, ORDER).status_code == 200
        assert "Zonos webhook without a type (id order_8f2c1a)" in capsys.readouterr().out

    @pytest.mark.parametrize("space", [True, False])
    def test_optional_space(self, client, space):
        raw = json.dumps(SHIPMENT_CREATED).encode()
        assert send(client, raw, signature=sign(raw, space=space)).status_code == 200

    def test_timestamp_is_not_signed(self, client):
        raw = json.dumps(SHIPMENT_CREATED).encode()
        assert send(client, raw, signature=sign(raw, timestamp="1")).status_code == 200

    def test_exact_bytes(self, client):
        raw = '{\n  "eventType": "SHIPMENT_CANCELED",  "id": "shipment_é ☃"\n}'.encode()
        assert send(client, raw).status_code == 200

    def test_any_content_type(self, client):
        assert send(client, SHIPMENT_CREATED, content_type="text/plain").status_code == 200

    def test_unhandled_type(self, client, capsys):
        assert send(client, {"eventType": "ORDER_REFUND_CREATED"}).status_code == 200
        assert "Unhandled Zonos webhook type: ORDER_REFUND_CREATED" in capsys.readouterr().out


class TestRejected:
    def test_missing_signature(self, client):
        assert send(client, ORDER, signature=None).status_code == 401

    def test_wrong_secret(self, client):
        raw = json.dumps(ORDER).encode()
        assert send(client, raw, signature=sign(raw, key="another-secret")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(ORDER).encode()
        assert send(client, raw.replace(b"OPEN", b"CANCELED"), signature=sign(raw)).status_code == 401

    @pytest.mark.parametrize(
        "make_header",
        [
            lambda b, h: "",
            lambda b, h: b,
            lambda b, h: f"hmac={b},timestamp={TIMESTAMP}",
            lambda b, h: f"timestamp={TIMESTAMP},  hmac={b}",
            lambda b, h: f"timestamp={TIMESTAMP};hmac={b}",
            lambda b, h: f"timestamp={TIMESTAMP},hmac={b[:-1]}",
            lambda b, h: f"timestamp={TIMESTAMP},hmac={b}x",
            lambda b, h: f"timestamp={TIMESTAMP},hmac={h}",
            lambda b, h: f"timestamp={TIMESTAMP},hmac={'-' * 43}=",
            lambda b, h: f"timestamp=-1,hmac={b}",
            lambda b, h: f"timestamp=12a,hmac={b}",
            lambda b, h: f"timestamp=,hmac={b}",
            # The docs' placeholder value: not a SHA-256 digest
            lambda b, h: "timestamp=1723399999123,hmac=Y2FmZTEyMzQ1Ng==",
        ],
    )
    def test_malformed_header(self, client, make_header):
        raw = json.dumps(ORDER).encode()
        hex_digest = hmac.new(SECRET.encode(), raw, hashlib.sha256).hexdigest()
        assert send(client, raw, signature=make_header(hmac_of(raw), hex_digest)).status_code == 401


class TestBodyHandling:
    def test_invalid_json(self, client):
        assert send(client, b"not json").status_code == 400

    @pytest.mark.parametrize("raw", [b"null", b"[1,2]", b"42", b'"text"'])
    def test_non_object_body(self, client, raw):
        assert send(client, raw).status_code == 400

    @pytest.mark.parametrize(
        "body",
        [
            {"eventType": "SHIPMENT_CREATED", "id": 5, "tracking": "x"},
            {"eventType": 7, "id": None},
            {"eventType": "not a type", "orderReturnId": []},
        ],
    )
    def test_wrong_typed_fields(self, client, body):
        assert send(client, body).status_code == 200

    def test_unconfigured_secret(self, client, monkeypatch):
        monkeypatch.delenv("ZONOS_WEBHOOK_SECRET")
        assert send(client, ORDER).status_code == 500


def test_verify_function():
    body = b'{"id":"order_1"}'
    assert verify_zonos_signature(body, sign(body), SECRET) is True
    assert verify_zonos_signature(body, None, SECRET) is False
    assert verify_zonos_signature(body, sign(body) + "\n", SECRET) is False
    assert verify_zonos_signature(body, f"timestamp=١٢٣,hmac={hmac_of(body)}", SECRET) is False
