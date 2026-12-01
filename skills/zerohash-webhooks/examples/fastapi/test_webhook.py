import hashlib
import hmac
import json
import os
import time

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from fastapi.testclient import TestClient

# A throwaway RSA key pair stands in for zerohash's signing key in these tests.
PRIVATE_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)

# Set test environment variables before importing the app.
os.environ["ZEROHASH_WEBHOOK_SECRET"] = "test_shared_secret"
os.environ["ZEROHASH_RSA_PUBLIC_KEY"] = (
    PRIVATE_KEY.public_key()
    .public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.PKCS1)
    .decode("utf-8")
)

from main import app  # noqa: E402

client = TestClient(app)

WEBHOOK_SECRET = os.environ["ZEROHASH_WEBHOOK_SECRET"]

# The example body from zerohash's Trade Status update page.
TRADE_BODY = json.dumps(
    {
        "client_trade_id": "b3fbcf52-95f9-4624-9309-4f1306bdb176",
        "symbol": "ETH/USD",
        "timestamp": 1745554838289,
        "trade_id": "26d68f16-f9d2-4ab3-847e-bccf6f03a35e",
        "trade_state": "terminated",
    }
)

# The ACH credit example from zerohash's Payments status updates page.
PAYMENT_BODY = json.dumps(
    {
        "participant_code": "ABC123",
        "type": "credit",
        "transaction_id": "e8641f4b-2098-4f86-95ba-711151cee6a9",
        "account_label": "general",
        "payment_status": "posted",
        "expected_settlement_date": "2024-03-01",
    }
)


def sign_hmac(payload: str, timestamp: str, secret: str = WEBHOOK_SECRET) -> str:
    """Shared Secret method: hex HMAC-SHA256 of payload + timestamp."""
    return hmac.new(
        secret.encode("utf-8"), (payload + timestamp).encode("utf-8"), hashlib.sha256
    ).hexdigest()


def sign_rsa(payload: str, timestamp: str) -> str:
    """RSA method: hex RSA-PSS (SHA-256, maximum salt length) of payload + timestamp."""
    return PRIVATE_KEY.sign(
        (payload + timestamp).encode("utf-8"),
        padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.MAX_LENGTH),
        hashes.SHA256(),
    ).hex()


def now_ms() -> str:
    return str(int(time.time() * 1000))


def post(body: str, headers: dict):
    return client.post(
        "/webhooks/zerohash",
        content=body,
        headers={"content-type": "application/json", **headers},
    )


def test_missing_signature_returns_400():
    res = post(TRADE_BODY, {"x-zh-hook-payload-type": "trade.status_changed"})
    assert res.status_code == 400


def test_valid_shared_secret_signature_returns_200():
    ts = now_ms()
    res = post(
        TRADE_BODY,
        {
            "x-zh-hook-payload-type": "trade.status_changed",
            "x-zh-hook-notification-id": "notification_1",
            "x-zh-hook-timestamp": ts,
            "x-zh-hook-signature": sign_hmac(TRADE_BODY, ts),
        },
    )
    assert res.status_code == 200
    assert res.json() == {"received": True}


def test_valid_rsa_signature_returns_200():
    ts = now_ms()
    res = post(
        PAYMENT_BODY,
        {
            "x-zh-hook-payload-type": "payment_status_changed",
            "x-zh-hook-timestamp": ts,
            "x-zh-hook-rsa-signature": sign_rsa(PAYMENT_BODY, ts),
        },
    )
    assert res.status_code == 200


def test_rsa_signature_over_other_body_returns_400():
    ts = now_ms()
    res = post(
        PAYMENT_BODY,
        {
            "x-zh-hook-payload-type": "payment_status_changed",
            "x-zh-hook-timestamp": ts,
            "x-zh-hook-rsa-signature": sign_rsa(TRADE_BODY, ts),
        },
    )
    assert res.status_code == 400


def test_wrong_secret_returns_400():
    ts = now_ms()
    res = post(
        TRADE_BODY,
        {
            "x-zh-hook-payload-type": "trade.status_changed",
            "x-zh-hook-timestamp": ts,
            "x-zh-hook-signature": sign_hmac(TRADE_BODY, ts, "wrong_secret"),
        },
    )
    assert res.status_code == 400


def test_expired_timestamp_returns_400():
    ts = str(int(time.time() * 1000) - 10 * 60 * 1000)
    res = post(
        TRADE_BODY,
        {
            "x-zh-hook-payload-type": "trade.status_changed",
            "x-zh-hook-timestamp": ts,
            "x-zh-hook-signature": sign_hmac(TRADE_BODY, ts),
        },
    )
    assert res.status_code == 400


def test_seconds_timestamp_returns_400():
    """zerohash sends milliseconds, so a seconds value is far outside the window."""
    ts = str(int(time.time()))
    res = post(
        TRADE_BODY,
        {
            "x-zh-hook-payload-type": "trade.status_changed",
            "x-zh-hook-timestamp": ts,
            "x-zh-hook-signature": sign_hmac(TRADE_BODY, ts),
        },
    )
    assert res.status_code == 400


def test_health_returns_ok():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
