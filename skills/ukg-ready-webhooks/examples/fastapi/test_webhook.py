import json
import os

# Set test environment variables before importing the app
AUTH = "Bearer 7f3c9a1e5b2d4c68a0e1f2d3c4b5a697"
os.environ["UKG_READY_AUTHORIZATION"] = AUTH

import base64

from fastapi.testclient import TestClient

from main import app, safe_equal, verify_ukg_ready_request

client = TestClient(app)

# Bodies from UKG's Webhooks Events Catalog example (ACCOUNT_CREATED) and the Employee
# Schedule Update page's example (WeekScheduleWithCcTable omitted; email and company name
# replaced with placeholders).
ACCOUNT_CREATED = {
    "EventId": "abc123",
    "EventTime": "2025-08-10T14:45:00Z",
    "EventType": "ACCOUNT_CREATED",
    "Payload": {
        "AccountFirstName": "John",
        "AccountLastName": "Doe",
        "AccountPrimaryEmail": "john.doe@example.com",
        "EmployeeId": "EMP001",
    },
    "CompanyName": "Your Company Name",
}
SCHEDULE_UPDATE = {
    "EventId": "12345",
    "EventTime": "2026-03-29T18:27:00Z",
    "EventType": "EMPLOYEE_SCHEDULE_UPDATE",
    "Payload": {
        "WeekScheduleTable": {
            "items": [
                {
                    "scheduleDate": "04/02/2026",
                    "shifts": [{"fromTimeMin": "06:27a", "fromTimeMax": "", "toTimeMin": "06:34p",
                                "toTimeMax": "", "totalTime": "12.11"}],
                }
            ]
        },
        "PrimaryEmail": "user1@example.com",
        "EmployeeId": "EE01",
        "EmployeeIdentifier": "4370412164",
        "CompanyName": "Your Company Name",
    },
}


def post(body=None, headers=None, content_type="application/json"):
    content = body if body is not None else json.dumps(ACCOUNT_CREATED)
    return client.post(
        "/webhooks/ukg-ready",
        content=content,
        headers={"Content-Type": content_type, **(headers or {})},
    )


class TestUkgReadyWebhook:
    def test_accepts_full_authorization_header(self):
        res = post(headers={"Authorization": AUTH})
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_accepts_schedule_update_payload(self):
        assert post(json.dumps(SCHEDULE_UPDATE), {"Authorization": AUTH}).status_code == 200

    def test_rejects_missing_header(self):
        assert post().status_code == 401

    def test_rejects_wrong_token(self):
        assert post(headers={"Authorization": "Bearer wrong-token"}).status_code == 401

    def test_rejects_token_without_bearer_prefix(self):
        assert post(headers={"Authorization": AUTH.replace("Bearer ", "")}).status_code == 401

    def test_rejects_basic_credentials(self):
        basic = "Basic " + base64.b64encode(b"user:pass").decode()
        assert post(headers={"Authorization": basic}).status_code == 401

    def test_authenticates_regardless_of_content_type(self):
        res = post(json.dumps(ACCOUNT_CREATED), {"Authorization": AUTH}, "text/plain")
        assert res.status_code == 200

    def test_invalid_json_returns_400(self):
        assert post("not json", {"Authorization": AUTH}).status_code == 400

    def test_json_array_returns_400(self):
        assert post("[1,2]", {"Authorization": AUTH}).status_code == 400


class TestHelpers:
    def test_never_accepts_when_unconfigured(self):
        assert verify_ukg_ready_request({"authorization": "Bearer x"}, {}) is False
        assert verify_ukg_ready_request({"authorization": ""}, {"UKG_READY_AUTHORIZATION": ""}) is False

    def test_safe_equal_handles_non_ascii(self):
        assert safe_equal("Bearer é", "Bearer é") is True
        assert safe_equal("Bearer é", "Bearer e") is False
