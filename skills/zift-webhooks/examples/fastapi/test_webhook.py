from fastapi.testclient import TestClient

from main import app, ack_body, event_category

client = TestClient(app)

# Zift's documented Billing Notifications sample payload (api.zift.io/#webhooks).
NOTIFICATION = {
    "notificationId": 81104,
    "eventCode": "billing.transaction-created",
    "eventDate": 1685741738000,
    "dataType": "object",
    "data": {
        "objectType": "payment",
        "accountId": 7128001,
        "customerId": 189924,
        "customerCode": "189924",
        "id": 1824364,
        "code": "1824364",
        "type": "RI",
    },
}


class TestAckBody:
    def test_echoes_integer_id(self):
        body = ack_body({"notificationId": 272638})
        assert body == {"notificationId": 272638}
        assert isinstance(body["notificationId"], int)

    def test_echoes_string_id(self):
        body = ack_body({"notificationId": "272638"})
        assert body == {"notificationId": "272638"}
        assert isinstance(body["notificationId"], str)


class TestEventCategory:
    def test_billing(self):
        assert event_category("billing.subscription-created") == "billing"
        assert event_category("billing.transaction-created") == "billing"

    def test_processing(self):
        assert event_category("processing.return-processed") == "processing"

    def test_unknown(self):
        assert event_category("other.thing") == "unknown"
        assert event_category(None) == "unknown"
        assert event_category(42) == "unknown"


class TestZiftWebhook:
    def test_acknowledges_by_echoing_notification_id(self):
        response = client.post("/webhooks/zift", json=NOTIFICATION)
        assert response.status_code == 200
        assert response.json() == {"notificationId": 81104}

    def test_preserves_string_notification_id(self):
        payload = {**NOTIFICATION, "notificationId": "272638"}
        response = client.post("/webhooks/zift", json=payload)
        assert response.status_code == 200
        assert response.json() == {"notificationId": "272638"}

    def test_missing_notification_id_returns_400(self):
        payload = {k: v for k, v in NOTIFICATION.items() if k != "notificationId"}
        response = client.post("/webhooks/zift", json=payload)
        assert response.status_code == 400

    def test_handles_billing_and_processing_events(self):
        for event_code in [
            "billing.subscription-created",
            "billing.transaction-created",
            "processing.return-processed",
        ]:
            payload = {**NOTIFICATION, "eventCode": event_code}
            response = client.post("/webhooks/zift", json=payload)
            assert response.status_code == 200, f"Failed for eventCode: {event_code}"
            assert response.json() == {"notificationId": 81104}


class TestHealth:
    def test_health_returns_ok(self):
        response = client.get("/health")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}
