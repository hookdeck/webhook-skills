import hashlib
import hmac
import json
import os

from fastapi.testclient import TestClient

# Set test environment variables before importing app
os.environ["RECURLY_WEBHOOK_SECRET"] = "test_endpoint_secret"
os.environ.pop("RECURLY_WEBHOOK_USER", None)
os.environ.pop("RECURLY_WEBHOOK_PASSWORD", None)

from main import app

client = TestClient(app)

WEBHOOK_SECRET = "test_endpoint_secret"


def generate_recurly_signature(payload: str, secret: str, timestamp: str = "1659641851000") -> str:
    """Generate a valid Recurly signature header for testing.

    HMAC-SHA256 over f"{timestamp}.{payload}", hex-encoded -> "<timestamp>,<sig>".
    """
    signature = hmac.new(
        secret.encode("utf-8"),
        f"{timestamp}.{payload}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{timestamp},{signature}"


# Recurly's documented "New subscription" JSON example.
NEW_SUBSCRIPTION_PAYLOAD = json.dumps(
    {
        "id": "ra8foq26o2dt",
        "object_type": "subscription",
        "site_id": "qc326l1hl8k9",
        "event_type": "created",
        "event_time": "2022-07-26T22:01:56Z",
        "uuid": "63ab531e1d5b1d47eaf1ef44eeb853c3",
    }
)


class TestRecurlyWebhook:
    def test_missing_signature_returns_400(self):
        response = client.post(
            "/webhooks/recurly",
            content=NEW_SUBSCRIPTION_PAYLOAD,
            headers={"Content-Type": "application/json"},
        )
        assert response.status_code == 400
        assert "Missing recurly-signature" in response.text

    def test_invalid_signature_returns_400(self):
        response = client.post(
            "/webhooks/recurly",
            content=NEW_SUBSCRIPTION_PAYLOAD,
            headers={
                "Content-Type": "application/json",
                "recurly-signature": "1659641851000,deadbeef",
            },
        )
        assert response.status_code == 400
        assert "Invalid signature" in response.text

    def test_tampered_payload_returns_400(self):
        # Sign the original body, then send a modified one
        signature = generate_recurly_signature(NEW_SUBSCRIPTION_PAYLOAD, WEBHOOK_SECRET)
        tampered = NEW_SUBSCRIPTION_PAYLOAD.replace('"created"', '"canceled"')
        response = client.post(
            "/webhooks/recurly",
            content=tampered,
            headers={
                "Content-Type": "application/json",
                "recurly-signature": signature,
            },
        )
        assert response.status_code == 400

    def test_valid_signature_returns_200(self):
        signature = generate_recurly_signature(NEW_SUBSCRIPTION_PAYLOAD, WEBHOOK_SECRET)
        response = client.post(
            "/webhooks/recurly",
            content=NEW_SUBSCRIPTION_PAYLOAD,
            headers={
                "Content-Type": "application/json",
                "recurly-signature": signature,
            },
        )
        assert response.status_code == 200
        assert response.json() == {"received": True}

    def test_accepts_any_of_multiple_signatures(self):
        # Header carries an old (expiring) signature and the current valid one
        timestamp = "1659641851000"
        valid = hmac.new(
            WEBHOOK_SECRET.encode("utf-8"),
            f"{timestamp}.{NEW_SUBSCRIPTION_PAYLOAD}".encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()
        header = f"{timestamp},{'0' * 64},{valid}"
        response = client.post(
            "/webhooks/recurly",
            content=NEW_SUBSCRIPTION_PAYLOAD,
            headers={
                "Content-Type": "application/json",
                "recurly-signature": header,
            },
        )
        assert response.status_code == 200

    def test_handles_different_notification_types(self):
        events = [
            ("subscription", "created"),
            ("subscription", "updated"),
            ("subscription", "canceled"),
            ("subscription", "expired"),
            ("subscription", "renewed"),
            ("payment", "succeeded"),
            ("payment", "failed"),
            ("gift_card", "purchased"),
        ]
        for object_type, event_type in events:
            body = json.dumps(
                {
                    "id": "ra8foq26o2dt",
                    "object_type": object_type,
                    "site_id": "qc326l1hl8k9",
                    "event_type": event_type,
                    "event_time": "2022-07-26T22:01:56Z",
                    "uuid": "63ab531e1d5b1d47eaf1ef44eeb853c3",
                }
            )
            signature = generate_recurly_signature(body, WEBHOOK_SECRET)
            response = client.post(
                "/webhooks/recurly",
                content=body,
                headers={
                    "Content-Type": "application/json",
                    "recurly-signature": signature,
                },
            )
            assert response.status_code == 200, f"Failed for {object_type}.{event_type}"


class TestHealth:
    def test_health_returns_ok(self):
        response = client.get("/health")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}
